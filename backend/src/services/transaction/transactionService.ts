/**
 * Transaction Service - 交易服务
 *
 * 职责：
 * 1. 交易CRUD操作
 * 2. 仓位自动管理（买入创建/更新仓位，卖出减少/平仓）
 * 3. 成本计算（同花顺持仓成本口径：买入增加成本，部分卖出用卖出净回款冲减剩余持仓成本）
 * 4. 批量导入交易
 */

import { prisma } from '../../db/prisma.js'
import { Prisma } from '@prisma/client'
import { priceService } from '../price/priceService.js'
import { ensureUser } from '../../utils/user.js'
import * as XLSX from 'xlsx'
import { sha256, stableJson, tradeLedgerService, type PositionEffectPolicy } from '../trade-ledger/tradeLedgerService.js'
import { planExecutionService } from '../trade-ledger/planExecutionService.js'

const getOpenPositionKey = (userId: string, assetId: string) => `${userId}:${assetId}`

export type CostMethod = 'weighted_average' | 'fifo' | 'lifo'

export interface CreateTransactionParams {
  userId: string
  assetId: string
  type: 'buy' | 'sell' | 'dividend' | 'fee' | 'deposit' | 'withdraw'
  quantity: number
  price: number
  fee?: number
  broker?: string
  confirmationNo?: string
  executedAt?: Date
  notes?: string
  adviceActionId?: string
  source?: string
  sourceImportKey?: string
  sourceCaptureRowId?: string
  ingestionBatchId?: string
  supersedesTransactionId?: string
  sleeveType?: 'core' | 'volatility'
  volatilityTradeDraftId?: string
  /**
   * Screenshot history is often already reflected by a newer holdings snapshot.
   * record_only persists the fill for audit/deduplication without replaying its
   * position or cash effect.
   */
  positionEffect?: 'apply' | 'record_only'
}

export interface TransactionFilters {
  assetId?: string
  type?: string
  startDate?: Date
  endDate?: Date
  status?: string
  page?: number
  limit?: number
}

export interface ImportMapping {
  date: string
  symbol: string
  type: string
  quantity: string
  price: string
  amount?: string
  fee?: string
  broker?: string
  confirmationNo?: string
}

class TransactionService {
  private estimateOpenMarketValue(quantity: number, currentPrice?: number | null, fallbackPrice?: number) {
    const price = currentPrice && currentPrice > 0 ? currentPrice : fallbackPrice || 0
    return quantity * price
  }

  private getBuyCost(quantity: number, price: number, fee: number) {
    return quantity * price + fee
  }

  private getSellProceeds(quantity: number, price: number, fee: number) {
    return quantity * price - fee
  }

  private getAverageCost(costBasis: number, quantity: number) {
    return quantity > 0 ? costBasis / quantity : 0
  }

  /**
   * 创建交易
   * 使用事务确保数据一致性
   */
  async createTransaction(params: CreateTransactionParams, transactionClient?: Prisma.TransactionClient) {
    // Reuse the caller's transaction when present. Opening a second Prisma
    // client query here deadlocks SQLite while screenshot confirmation holds
    // an interactive write transaction.
    await ensureUser(transactionClient || prisma, params.userId)

    const amount = params.quantity * params.price
    const fee = params.fee || 0

    const create = async (tx: Prisma.TransactionClient) => {
      if (params.sourceImportKey || params.sourceCaptureRowId) {
        const candidates = await tx.transaction.findMany({
          where: {
            OR: [
              ...(params.sourceImportKey ? [{ sourceImportKey: params.sourceImportKey }] : []),
              ...(params.sourceCaptureRowId ? [{ sourceCaptureRowId: params.sourceCaptureRowId }] : []),
            ],
          },
          include: { asset: true },
          take: 2,
        })
        if (candidates.length > 1 || (candidates[0] && (
          candidates[0].userId !== params.userId
          || candidates[0].assetId !== params.assetId
          || candidates[0].type !== params.type
          || Math.abs(candidates[0].quantity - params.quantity) > 0.000001
          || Math.abs(candidates[0].price - params.price) > 0.000001
          || Math.abs(candidates[0].fee - fee) > 0.000001
        ))) {
          const error = new Error('Existing transaction dedupe key conflicts with different economic facts') as Error & { statusCode?: number; code?: string }
          error.statusCode = 409
          error.code = 'TRANSACTION_DEDUPE_CONFLICT'
          throw error
        }
        if (candidates[0]) return candidates[0]
      }
      const asset = await tx.asset.findUnique({ where: { id: params.assetId } })
      if (!asset) {
        throw new Error('Asset not found')
      }

      if (
        (asset.type === 'stock' || asset.type === 'etf') &&
        (params.type === 'buy' || params.type === 'sell') &&
        params.quantity % 100 !== 0
      ) {
        const error = new Error('股票/ETF交易数量必须是100股的整数倍') as Error & { statusCode?: number }
        error.statusCode = 400
        throw error
      }

      if (params.positionEffect === 'record_only') {
        const existingPosition = await tx.position.findFirst({
          where: { userId: params.userId, assetId: params.assetId, status: 'open' },
        })
        return tx.transaction.create({
          data: {
            userId: params.userId,
            assetId: params.assetId,
            positionId: existingPosition?.id,
            type: params.type,
            quantity: params.quantity,
            price: params.price,
            fee,
            amount: this.calculateSignedAmount(params.type, amount, fee),
            broker: params.broker,
            confirmationNo: params.confirmationNo,
            executedAt: params.executedAt || new Date(),
            notes: params.notes,
            source: params.source,
            positionEffect: 'record_only',
            ingestionBatchId: params.ingestionBatchId,
            supersedesTransactionId: params.supersedesTransactionId,
            sleeveType: params.sleeveType,
            volatilityTradeDraftId: params.volatilityTradeDraftId,
            adviceActionId: params.adviceActionId,
            sourceImportKey: params.sourceImportKey,
            sourceCaptureRowId: params.sourceCaptureRowId,
          },
          include: { asset: true },
        })
      }

      const openPositionBeforeTrade = params.type === 'buy' || params.type === 'sell'
        ? await tx.position.findFirst({
          where: { userId: params.userId, assetId: params.assetId, status: 'open' },
          include: { sleeveAllocation: true },
        })
        : null
      if (openPositionBeforeTrade?.sleeveAllocation?.status === 'active' && !params.sleeveType) {
        const error = new Error('已启用核心仓/波动仓拆分，买卖必须指定 sleeveType') as Error & { statusCode?: number }
        error.statusCode = 400
        throw error
      }
      if (params.sleeveType && !['core', 'volatility'].includes(params.sleeveType)) {
        const error = new Error('sleeveType must be core or volatility') as Error & { statusCode?: number }
        error.statusCode = 400
        throw error
      }

      // 创建交易记录
      const transaction = await tx.transaction.create({
        data: {
          userId: params.userId,
          assetId: params.assetId,
          type: params.type,
          quantity: params.quantity,
          price: params.price,
          fee,
          amount: this.calculateSignedAmount(params.type, amount, fee),
          broker: params.broker,
          confirmationNo: params.confirmationNo,
          executedAt: params.executedAt || new Date(),
          notes: params.notes,
          source: params.source,
          positionEffect: params.positionEffect || 'apply',
          ingestionBatchId: params.ingestionBatchId,
          supersedesTransactionId: params.supersedesTransactionId,
          sleeveType: params.sleeveType,
          volatilityTradeDraftId: params.volatilityTradeDraftId,
          adviceActionId: params.adviceActionId,
          sourceImportKey: params.sourceImportKey,
          sourceCaptureRowId: params.sourceCaptureRowId,
        },
        include: { asset: true },
      })

      const position = params.type === 'buy' || params.type === 'sell'
        ? await this.updatePositionFromTransaction(tx, transaction)
        : await this.updateCashPositionFromTransaction(tx, transaction, asset.type)

      // 更新交易的positionId
      if (position) {
        await tx.transaction.update({
          where: { id: transaction.id },
          data: { positionId: position.id },
        })
        transaction.positionId = position.id
        if (params.type === 'buy' || params.type === 'sell') {
          await this.updateSleeveFromTransaction(tx, {
            id: transaction.id,
            userId: params.userId,
            positionId: position.id,
            type: params.type,
            quantity: params.quantity,
            price: params.price,
            fee,
            sleeveType: params.sleeveType,
            volatilityTradeDraftId: params.volatilityTradeDraftId,
            executedAt: params.executedAt || new Date(),
          })
        }
      }

      return transaction
    }
    return transactionClient ? create(transactionClient) : prisma.$transaction(create)
  }

  private async updateSleeveFromTransaction(
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    transaction: {
      id: string
      userId: string
      positionId: string
      type: 'buy' | 'sell'
      quantity: number
      price: number
      fee: number
      sleeveType?: 'core' | 'volatility'
      volatilityTradeDraftId?: string
      executedAt: Date
    }
  ) {
    const allocation = await tx.positionSleeveAllocation.findUnique({ where: { positionId: transaction.positionId } })
    if (!allocation || allocation.status !== 'active') return
    if (!transaction.sleeveType) throw new Error('Active sleeve allocation requires sleeveType')

    let coreQuantityDelta = 0
    let volatilityQuantityDelta = 0
    let volatilityCashDelta = 0
    let volatilityCostBasisDelta = 0
    let volatilityRealizedPnlDelta = 0
    const gross = transaction.quantity * transaction.price

    if (transaction.sleeveType === 'core') {
      if (transaction.type === 'sell' && transaction.quantity > allocation.coreQuantity) {
        throw new Error('Sell quantity exceeds core sleeve quantity')
      }
      coreQuantityDelta = transaction.type === 'buy' ? transaction.quantity : -transaction.quantity
    } else if (transaction.type === 'buy') {
      const totalCost = gross + transaction.fee
      if (totalCost > allocation.volatilityCash + 0.01) {
        throw new Error('Buy amount exceeds volatility sleeve cash')
      }
      volatilityQuantityDelta = transaction.quantity
      volatilityCashDelta = -totalCost
      volatilityCostBasisDelta = totalCost
    } else {
      if (transaction.quantity > allocation.volatilityQuantity) {
        throw new Error('Sell quantity exceeds volatility sleeve quantity')
      }
      const netProceeds = gross - transaction.fee
      const carryingCost = allocation.volatilityQuantity > 0
        ? allocation.volatilityCostBasis * (transaction.quantity / allocation.volatilityQuantity)
        : 0
      volatilityQuantityDelta = -transaction.quantity
      volatilityCashDelta = netProceeds
      volatilityCostBasisDelta = -carryingCost
      volatilityRealizedPnlDelta = netProceeds - carryingCost
    }

    const updated = await tx.positionSleeveAllocation.update({
      where: { id: allocation.id },
      data: {
        coreQuantity: { increment: coreQuantityDelta },
        volatilityQuantity: { increment: volatilityQuantityDelta },
        volatilityCash: { increment: volatilityCashDelta },
        volatilityCostBasis: { increment: volatilityCostBasisDelta },
        volatilityRealizedPnl: { increment: volatilityRealizedPnlDelta },
        version: { increment: 1 },
      },
    })
    const remainingQuantity = updated.coreQuantity + updated.volatilityQuantity
    if (remainingQuantity <= 0.000001) {
      await tx.positionSleeveAllocation.update({
        where: { id: allocation.id },
        data: { status: 'closed', closedAt: new Date(), version: { increment: 1 } },
      })
    }
    await tx.positionSleeveLedgerEntry.create({
      data: {
        allocationId: allocation.id,
        userId: transaction.userId,
        positionId: transaction.positionId,
        transactionId: transaction.id,
        entryType: transaction.type,
        sleeveType: transaction.sleeveType,
        quantityDelta: transaction.sleeveType === 'core' ? coreQuantityDelta : volatilityQuantityDelta,
        cashDelta: volatilityCashDelta,
        costBasisDelta: volatilityCostBasisDelta,
        realizedPnlDelta: volatilityRealizedPnlDelta,
        price: transaction.price,
        fee: transaction.fee,
        occurredAt: transaction.executedAt,
        metadataJson: JSON.stringify({
          volatilityTradeDraftId: transaction.volatilityTradeDraftId || null,
          gross,
        }),
      },
    })
    if (transaction.volatilityTradeDraftId) {
      await tx.volatilityTradeDraft.update({
        where: { id: transaction.volatilityTradeDraftId },
        data: { status: 'confirmed', confirmedAt: transaction.executedAt },
      })
    }
  }

  private calculateSignedAmount(type: string, grossAmount: number, fee: number): number {
    switch (type) {
      case 'buy':
      case 'fee':
      case 'withdraw':
        return -(grossAmount + fee)
      case 'sell':
        return grossAmount - fee
      case 'dividend':
      case 'deposit':
        return grossAmount - fee
      default:
        return grossAmount - fee
    }
  }

  /**
   * 根据交易更新仓位
   * 买入: 创建新仓位或更新现有仓位
   * 卖出: 减少仓位数量或平仓，计算已实现盈亏
   */
  async updatePositionFromTransaction(
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    transaction: {
      id: string
      userId: string
      assetId: string
      type: string
      quantity: number
      price: number
      fee: number
    }
  ) {
    const existingPosition = await tx.position.findFirst({
      where: {
        userId: transaction.userId,
        assetId: transaction.assetId,
        status: 'open',
      },
    })

    if (transaction.type === 'buy') {
      if (existingPosition) {
        // 更新现有仓位 - 加权平均法
        const totalQty = existingPosition.quantity + transaction.quantity
        const totalCost = (existingPosition.costBasis || 0) + this.getBuyCost(transaction.quantity, transaction.price, transaction.fee)
        const newAvgCost = this.getAverageCost(totalCost, totalQty)
        const newMarketValue = this.estimateOpenMarketValue(
          totalQty,
          existingPosition.currentPrice,
          transaction.price
        )

        return tx.position.update({
          where: { id: existingPosition.id },
          data: {
            quantity: totalQty,
            avgCost: newAvgCost,
            costBasis: totalCost,
            currentPrice: existingPosition.currentPrice || transaction.price,
            marketValue: newMarketValue,
            unrealizedPnl: newMarketValue - totalCost,
          },
        })
      } else {
        // 创建新仓位
        const costBasis = transaction.quantity * transaction.price + transaction.fee
        const marketValue = transaction.quantity * transaction.price
        try {
          return await tx.position.create({
            data: {
              userId: transaction.userId,
              assetId: transaction.assetId,
              openKey: getOpenPositionKey(transaction.userId, transaction.assetId),
              quantity: transaction.quantity,
              avgCost: transaction.price,
              currentPrice: transaction.price,
              costBasis,
              marketValue,
              unrealizedPnl: marketValue - costBasis,
              realizedPnl: 0,
              source: 'manual',
            },
          })
        } catch (error) {
          if ((error as { code?: string }).code !== 'P2002') throw error
          const racedPosition = await tx.position.findFirst({
            where: {
              userId: transaction.userId,
              assetId: transaction.assetId,
              status: 'open',
            },
          })
          if (!racedPosition) throw error

          const totalQty = racedPosition.quantity + transaction.quantity
          const totalCost = (racedPosition.costBasis || 0) + costBasis
          const newAvgCost = this.getAverageCost(totalCost, totalQty)
          const newMarketValue = this.estimateOpenMarketValue(totalQty, racedPosition.currentPrice, transaction.price)

          return tx.position.update({
            where: { id: racedPosition.id },
            data: {
              quantity: totalQty,
              avgCost: newAvgCost,
              costBasis: totalCost,
              currentPrice: racedPosition.currentPrice || transaction.price,
              marketValue: newMarketValue,
              unrealizedPnl: newMarketValue - totalCost,
            },
          })
        }
      }
    } else if (transaction.type === 'sell') {
      if (!existingPosition) {
        throw new Error('No open position to sell')
      }

      const remainingQty = existingPosition.quantity - transaction.quantity
      const sellValue = this.getSellProceeds(transaction.quantity, transaction.price, transaction.fee)

      if (remainingQty <= 0) {
        // 平仓 - 计算已实现盈亏
        const totalRealizedPnl = existingPosition.realizedPnl + sellValue - (existingPosition.costBasis || 0)
        return tx.position.update({
          where: { id: existingPosition.id },
          data: {
            quantity: 0,
            costBasis: 0,
            status: 'closed',
            openKey: null,
            closedAt: new Date(),
            marketValue: 0,
            unrealizedPnl: 0,
            realizedPnl: totalRealizedPnl,
          },
        })
      } else {
        // 同花顺持仓成本口径：部分卖出时用卖出净回款冲减剩余持仓成本。
        // 盈亏被体现在剩余持仓成本价中，不再单独累加到 open position.realizedPnl。
        const newCostBasis = (existingPosition.costBasis || 0) - sellValue
        const newAvgCost = this.getAverageCost(newCostBasis, remainingQty)
        const newMarketValue = this.estimateOpenMarketValue(
          remainingQty,
          existingPosition.currentPrice,
          transaction.price
        )
        return tx.position.update({
          where: { id: existingPosition.id },
          data: {
            quantity: remainingQty,
            avgCost: newAvgCost,
            costBasis: newCostBasis,
            currentPrice: existingPosition.currentPrice || transaction.price,
            marketValue: newMarketValue,
            unrealizedPnl: newMarketValue - newCostBasis,
            realizedPnl: existingPosition.realizedPnl,
          },
        })
      }
    }

    return null
  }

  private async updateCashPositionFromTransaction(
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    transaction: {
      userId: string
      assetId: string
      type: string
      quantity: number
      price: number
      fee: number
    },
    assetType: string
  ) {
    if (assetType !== 'cash') {
      return null
    }

    const signedAmount = this.calculateSignedAmount(
      transaction.type,
      transaction.quantity * transaction.price,
      transaction.fee
    )
    const existingPosition = await tx.position.findFirst({
      where: {
        userId: transaction.userId,
        assetId: transaction.assetId,
        status: 'open',
      },
    })

    if (existingPosition) {
      const marketValue = Math.max(0, (existingPosition.marketValue || 0) + signedAmount)
      return tx.position.update({
        where: { id: existingPosition.id },
        data: {
          quantity: marketValue,
          avgCost: 1,
          currentPrice: 1,
          marketValue,
          costBasis: marketValue,
          unrealizedPnl: 0,
        },
      })
    }

    const openingValue = Math.max(0, signedAmount)
    try {
      return await tx.position.create({
        data: {
          userId: transaction.userId,
          assetId: transaction.assetId,
          openKey: getOpenPositionKey(transaction.userId, transaction.assetId),
          quantity: openingValue,
          avgCost: 1,
          currentPrice: 1,
          costBasis: openingValue,
          marketValue: openingValue,
          unrealizedPnl: 0,
          realizedPnl: 0,
          source: 'manual',
        },
      })
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error
      const racedPosition = await tx.position.findFirst({
        where: {
          userId: transaction.userId,
          assetId: transaction.assetId,
          status: 'open',
        },
      })
      if (!racedPosition) throw error
      const marketValue = Math.max(0, (racedPosition.marketValue || 0) + signedAmount)
      return tx.position.update({
        where: { id: racedPosition.id },
        data: {
          quantity: marketValue,
          avgCost: 1,
          currentPrice: 1,
          marketValue,
          costBasis: marketValue,
          unrealizedPnl: 0,
        },
      })
    }
  }

  /**
   * 获取交易列表
   * 支持按资产/类型/时间范围筛选，分页返回
   */
  async getTransactions(userId: string, filters: TransactionFilters = {}) {
    const where: any = { userId }

    if (filters.assetId) where.assetId = filters.assetId
    if (filters.type) where.type = filters.type
    if (filters.status) where.status = filters.status
    if (filters.startDate || filters.endDate) {
      where.executedAt = {}
      if (filters.startDate) where.executedAt.gte = filters.startDate
      if (filters.endDate) where.executedAt.lte = filters.endDate
    }

    const page = filters.page || 1
    const limit = filters.limit || 20
    const skip = (page - 1) * limit

    const [transactions, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        include: { asset: true, position: true },
        orderBy: { executedAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.transaction.count({ where }),
    ])

    return {
      data: transactions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  /**
   * 批量导入交易
   * 解析Excel/CSV文件，支持自定义字段映射
   */
  async importTransactions(
    userId: string,
    file: Buffer,
    mapping: ImportMapping,
    options: {
      idempotencyKey?: string
      positionEffect?: Exclude<PositionEffectPolicy, 'not_applicable'>
      confirmedBy?: string
    } = {},
  ): Promise<{
    success: number
    failed: number
    total: number
    errors: Array<{ row: number; message: string }>
    ingestionBatchId: string
    positionEffectPolicy: string
  }> {
    if (!options.confirmedBy?.trim()) {
      const error = new Error('confirmedBy is required for transaction import') as Error & { statusCode?: number; code?: string }
      error.statusCode = 400
      error.code = 'HUMAN_CONFIRMATION_REQUIRED'
      throw error
    }
    const workbook = XLSX.read(file)
    const sheetName = workbook.SheetNames[0]
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName]) as any[]
    const positionEffect = options.positionEffect || 'apply'
    const errors: Array<{ row: number; message: string }> = []
    const normalizedRows: Array<{
      rowIndex: number
      assetId: string
      symbol: string
      type: string
      quantity: number
      price: number
      fee: number
      broker?: string
      confirmationNo?: string
      executedAt: Date
      sourceImportKey: string
      raw: Record<string, unknown>
    }> = []
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      try {
        const symbol = String(row[mapping.symbol] || '').trim()
        if (!symbol) throw new Error('Symbol is required')
        const asset = await prisma.asset.findUnique({ where: { symbol } })
        if (!asset) throw new Error(`Asset "${symbol}" not found`)
        const typeValue = String(row[mapping.type] || '').toLowerCase().trim()
        const type = typeValue === 'buy' || typeValue === 'b' || typeValue === '买入'
          ? 'buy'
          : typeValue === 'sell' || typeValue === 's' || typeValue === '卖出'
          ? 'sell'
          : typeValue === 'dividend' || typeValue === '分红'
          ? 'dividend'
          : typeValue === 'fee' || typeValue === '费用' || typeValue === '手续费'
          ? 'fee'
          : typeValue === 'deposit' || typeValue === '存入' || typeValue === '入金'
          ? 'deposit'
          : typeValue === 'withdraw' || typeValue === '取出' || typeValue === '出金'
          ? 'withdraw'
          : typeValue === 'split' || typeValue === 'split'
          ? 'split'
          : null
        if (!type) throw new Error(`Invalid transaction type: ${typeValue}`)
        const quantity = parseFloat(row[mapping.quantity])
        if (isNaN(quantity) || quantity <= 0) throw new Error(`Invalid quantity: ${row[mapping.quantity]}`)
        let price = parseFloat(row[mapping.price])
        if (isNaN(price) || price < 0) throw new Error(`Invalid price: ${row[mapping.price]}`)
        let importQuantity = quantity
        if (asset.type === 'gold' && price === 0) {
          const goldPriceResult = await priceService.getGoldPrice()
          if (goldPriceResult.isValid && goldPriceResult.price > 0) {
            importQuantity = quantity / goldPriceResult.price
            price = goldPriceResult.price
          } else {
            throw new Error(`无法获取实时金价，请手动输入金价`)
          }
        }
        const fee = mapping.fee ? parseFloat(row[mapping.fee]) || 0 : 0
        let executedAt: Date
        const dateValue = row[mapping.date]
        if (!dateValue) throw new Error('Date is required')
        if (typeof dateValue === 'number') {
          executedAt = new Date((dateValue - 25569) * 86400 * 1000)
        } else if (typeof dateValue === 'string') {
          executedAt = new Date(dateValue)
        } else {
          executedAt = dateValue as Date
        }

        if (isNaN(executedAt.getTime())) throw new Error(`Invalid date: ${dateValue}`)
        const broker = mapping.broker ? String(row[mapping.broker] || '') || undefined : undefined
        const confirmationNo = mapping.confirmationNo ? String(row[mapping.confirmationNo] || '') || undefined : undefined
        const economicFacts = { userId, symbol, type, quantity: importQuantity, price, fee, broker: broker || null, confirmationNo: confirmationNo || null, executedAt: executedAt.toISOString() }
        normalizedRows.push({
          rowIndex: i + 2,
          assetId: asset.id,
          symbol,
          type,
          quantity: importQuantity,
          price,
          fee,
          broker,
          confirmationNo,
          executedAt,
          sourceImportKey: confirmationNo ? `confirmation:${broker || 'unknown'}:${confirmationNo}` : `file-row:${sha256(economicFacts)}`,
          raw: row,
        })
      } catch (error) {
        errors.push({
          row: i + 2, // Excel行号从1开始，且有表头
          message: error instanceof Error ? error.message : 'Unknown error',
        })
      }
    }
    const normalizedByRow = new Map(normalizedRows.map((row) => [row.rowIndex, row]))
    const errorByRow = new Map(errors.map((error) => [error.row, error.message]))
    const idempotencyKey = options.idempotencyKey?.trim()
      || `file-import:${sha256(file)}:${sha256(mapping)}:${positionEffect}`
    const dates = normalizedRows.map((row) => row.executedAt.getTime())
    const { batch, reused } = await tradeLedgerService.stageBatch({
      userId,
      sourceType: 'file_import',
      idempotencyKey,
      positionEffectPolicy: positionEffect,
      coverageFrom: dates.length ? new Date(Math.min(...dates)) : null,
      coverageTo: dates.length ? new Date(Math.max(...dates)) : null,
      coverageKinds: ['trades'],
      evidenceRefs: [`file-sha256:${sha256(file)}`],
      rows: rows.map((raw, index) => {
        const rowIndex = index + 2
        const normalized = normalizedByRow.get(rowIndex)
        return {
          rowIndex,
          rowType: 'trade',
          normalized: normalized ? {
            assetId: normalized.assetId,
            symbol: normalized.symbol,
            type: normalized.type,
            quantity: normalized.quantity,
            price: normalized.price,
            fee: normalized.fee,
            broker: normalized.broker || null,
            confirmationNo: normalized.confirmationNo || null,
            executedAt: normalized.executedAt,
          } : {},
          raw,
          dedupeKey: normalized?.sourceImportKey,
          status: normalized ? 'new' as const : 'blocked' as const,
          conflict: normalized ? {} : { code: 'ROW_VALIDATION_FAILED', message: errorByRow.get(rowIndex) },
        }
      }),
    })
    if (errors.length > 0) {
      return { success: 0, failed: errors.length, total: rows.length, errors, ingestionBatchId: batch.id, positionEffectPolicy: positionEffect }
    }
    if (reused && (batch.status === 'confirmed' || batch.status === 'reconciled')) {
      await planExecutionService.suggestForIngestionBatch(userId, batch.id).catch(() => undefined)
      return { success: rows.length, failed: 0, total: rows.length, errors: [], ingestionBatchId: batch.id, positionEffectPolicy: positionEffect }
    }

    try {
      await prisma.$transaction(async (tx) => {
        for (const row of normalizedRows) {
          let transaction: { id: string }
          if (['buy', 'sell', 'dividend', 'fee', 'deposit', 'withdraw'].includes(row.type)) {
            transaction = await this.createTransaction({
              userId,
              assetId: row.assetId,
              type: row.type as CreateTransactionParams['type'],
              quantity: row.quantity,
              price: row.price,
              fee: row.fee,
              broker: row.broker,
              confirmationNo: row.confirmationNo,
              executedAt: row.executedAt,
              source: 'file_import_confirmed',
              sourceImportKey: row.sourceImportKey,
              ingestionBatchId: batch.id,
              positionEffect,
            }, tx)
          } else {
            transaction = await tx.transaction.create({
              data: {
                userId,
                assetId: row.assetId,
                type: row.type,
                quantity: row.quantity,
                price: row.price,
                fee: row.fee,
                amount: -(row.quantity * row.price),
                broker: row.broker,
                confirmationNo: row.confirmationNo,
                executedAt: row.executedAt,
                source: 'file_import_confirmed',
                sourceImportKey: row.sourceImportKey,
                ingestionBatchId: batch.id,
                positionEffect,
              },
            })
          }
          await tx.tradeIngestionRow.update({
            where: { batchId_rowIndex: { batchId: batch.id, rowIndex: row.rowIndex } },
            data: { status: 'confirmed', transactionId: transaction.id },
          })
        }
        await tx.tradeIngestionBatch.update({
          where: { id: batch.id },
          data: {
            status: 'confirmed',
            confirmedBy: options.confirmedBy,
            confirmedAt: new Date(),
            countsJson: stableJson({ total: rows.length, confirmed: rows.length, duplicate: 0, failed: 0 }),
            errorJson: '{}',
          },
        })
      }, { timeout: 30_000 })
    } catch (error) {
      await tradeLedgerService.markBatchFailed(batch.id, error)
      throw error
    }
    await planExecutionService.suggestForIngestionBatch(userId, batch.id).catch(() => undefined)
    return { success: rows.length, failed: 0, total: rows.length, errors: [], ingestionBatchId: batch.id, positionEffectPolicy: positionEffect }
  }

  /**
   * 更新交易信息
   * 注意：修改数量/价格会影响关联仓位，需要重新计算
   */
  async updateTransaction(
    transactionId: string,
    data: {
      quantity?: number
      price?: number
      fee?: number
      broker?: string
      confirmationNo?: string
      notes?: string
    }
  ) {
    return prisma.$transaction(async (tx) => {
      // 获取原交易
      const original = await tx.transaction.findUnique({
        where: { id: transactionId },
        include: { position: true, planExecutionLinks: { take: 1 }, supersededByTransaction: true },
      })

      if (!original) {
        throw new Error('Transaction not found')
      }
      if (original.sleeveType) {
        throw new Error('Sleeve transactions are immutable; record a correcting transaction to preserve the allocation ledger')
      }
      if (original.ingestionBatchId || original.planExecutionLinks.length > 0 || original.supersededByTransaction) {
        const error = new Error('Confirmed ledger transactions are immutable; create a correcting ingestion batch') as Error & { statusCode?: number; code?: string }
        error.statusCode = 409
        error.code = 'IMMUTABLE_LEDGER_TRANSACTION'
        throw error
      }

      // 回滚原交易对仓位的影响
      if (original.type === 'buy' || original.type === 'sell') {
        await this.reversePositionFromTransaction(tx, original)
      }

      // 计算新金额
      const newQuantity = data.quantity ?? original.quantity
      const newPrice = data.price ?? original.price
      const newFee = data.fee ?? original.fee
      const newAmount = newQuantity * newPrice

      // 更新交易
      const updated = await tx.transaction.update({
        where: { id: transactionId },
        data: {
          quantity: newQuantity,
          price: newPrice,
          fee: newFee,
          amount: this.calculateSignedAmount(original.type, newAmount, newFee),
          broker: data.broker ?? original.broker,
          confirmationNo: data.confirmationNo ?? original.confirmationNo,
          notes: data.notes ?? original.notes,
        },
        include: { asset: true },
      })

      // 重新应用新交易对仓位的影响
      if (original.type === 'buy' || original.type === 'sell') {
        const position = await this.updatePositionFromTransaction(tx, {
          ...updated,
          fee: newFee,
        })
        if (position) {
          await tx.transaction.update({
            where: { id: transactionId },
            data: { positionId: position.id },
          })
        }
      }

      return updated
    })
  }

  /**
   * 回滚交易对仓位的影响
   * 买入 -> 减少仓位
   * 卖出 -> 增加仓位
   */
  private async reversePositionFromTransaction(
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    transaction: {
      id: string
      userId: string
      assetId: string
      type: string
      quantity: number
      price: number
      fee: number
    }
  ) {
    const existingPosition = await tx.position.findFirst({
      where: {
        userId: transaction.userId,
        assetId: transaction.assetId,
        status: 'open',
      },
    })

    if (!existingPosition) return

    if (transaction.type === 'buy') {
      // 回滚买入 -> 减少仓位
      const remainingQty = existingPosition.quantity - transaction.quantity
      if (remainingQty <= 0) {
        await tx.position.update({
          where: { id: existingPosition.id },
          data: {
            quantity: 0,
            status: 'closed',
            openKey: null,
            closedAt: new Date(),
            marketValue: 0,
            unrealizedPnl: 0,
          },
        })
      } else {
        const costReduction = this.getBuyCost(transaction.quantity, transaction.price, transaction.fee)
        const newCostBasis = (existingPosition.costBasis || 0) - costReduction
        const newAvgCost = this.getAverageCost(newCostBasis, remainingQty)
        const newMarketValue = this.estimateOpenMarketValue(
          remainingQty,
          existingPosition.currentPrice,
          transaction.price
        )
        await tx.position.update({
          where: { id: existingPosition.id },
          data: {
            quantity: remainingQty,
            avgCost: newAvgCost,
            costBasis: newCostBasis,
            currentPrice: existingPosition.currentPrice || transaction.price,
            marketValue: newMarketValue,
            unrealizedPnl: newMarketValue - newCostBasis,
          },
        })
      }
    } else if (transaction.type === 'sell') {
      // 回滚卖出 -> 增加仓位
      const newQty = existingPosition.quantity + transaction.quantity
      const costAddition = this.getSellProceeds(transaction.quantity, transaction.price, transaction.fee)
      const newCostBasis = (existingPosition.costBasis || 0) + costAddition
      const newAvgCost = this.getAverageCost(newCostBasis, newQty)
      const newMarketValue = this.estimateOpenMarketValue(
        newQty,
        existingPosition.currentPrice,
        transaction.price
      )

      await tx.position.update({
        where: { id: existingPosition.id },
        data: {
          quantity: newQty,
          status: 'open',
          openKey: getOpenPositionKey(transaction.userId, transaction.assetId),
          closedAt: null,
          avgCost: newAvgCost,
          costBasis: newCostBasis,
          currentPrice: existingPosition.currentPrice || transaction.price,
          marketValue: newMarketValue,
          unrealizedPnl: newMarketValue - newCostBasis,
          realizedPnl: existingPosition.realizedPnl,
        },
      })
    }
  }

  /**
   * 删除交易
   * 同时回滚仓位
   */
  async deleteTransaction(transactionId: string) {
    return prisma.$transaction(async (tx) => {
      const transaction = await tx.transaction.findUnique({
        where: { id: transactionId },
        include: { planExecutionLinks: { take: 1 }, supersededByTransaction: true },
      })

      if (!transaction) {
        throw new Error('Transaction not found')
      }
      if (transaction.sleeveType) {
        throw new Error('Sleeve transactions are immutable; record a correcting transaction to preserve the allocation ledger')
      }
      if (transaction.ingestionBatchId || transaction.planExecutionLinks.length > 0 || transaction.supersededByTransaction) {
        const error = new Error('Confirmed ledger transactions are immutable; create a correcting ingestion batch') as Error & { statusCode?: number; code?: string }
        error.statusCode = 409
        error.code = 'IMMUTABLE_LEDGER_TRANSACTION'
        throw error
      }

      // 回滚仓位影响
      if (transaction.type === 'buy' || transaction.type === 'sell') {
        await this.reversePositionFromTransaction(tx, transaction)
      }

      // 删除交易
      await tx.transaction.delete({
        where: { id: transactionId },
      })

      return { success: true, transactionId }
    })
  }

  /**
   * 计算成本（加权平均法）
   * 可扩展支持FIFO/LIFO
   */
  calculateWeightedAverageCost(positions: Array<{ quantity: number; avgCost: number }>) {
    const totalQty = positions.reduce((sum, p) => sum + p.quantity, 0)
    const totalCost = positions.reduce((sum, p) => sum + p.quantity * p.avgCost, 0)
    return totalQty > 0 ? totalCost / totalQty : 0
  }

  /**
   * FIFO成本计算
   */
  calculateFIFOCost(
    lots: Array<{ quantity: number; price: number; remaining: number }>,
    sellQuantity: number
  ) {
    let remaining = sellQuantity
    let totalCost = 0

    for (const lot of lots) {
      if (remaining <= 0) break

      const qtyFromLot = Math.min(remaining, lot.remaining)
      totalCost += qtyFromLot * lot.price
      remaining -= qtyFromLot
    }

    return totalCost
  }

  /**
   * LIFO成本计算
   */
  calculateLIFOCost(
    lots: Array<{ quantity: number; price: number; remaining: number }>,
    sellQuantity: number
  ) {
    let remaining = sellQuantity
    let totalCost = 0
    const reversedLots = [...lots].reverse()

    for (const lot of reversedLots) {
      if (remaining <= 0) break

      const qtyFromLot = Math.min(remaining, lot.remaining)
      totalCost += qtyFromLot * lot.price
      remaining -= qtyFromLot
    }

    return totalCost
  }
}

export const transactionService = new TransactionService()
