import assert from 'node:assert/strict'
import { sandbox } from './market.mjs'
import { hash } from '../dist/platform/account-context/contracts.js'
import { attachExistingAccountApplicationHost } from '../dist/platform/account-context/applicationHost.js'

export async function accounts({db, userId, settings, now, channel, symbol, sampleFund, sampleRow, samplePortfolio, say}) {
  sandbox()
  const asOf=new Date(+now-4000).toISOString(),observed=new Date(asOf)
  const principal={principalId:userId,accountIds:new Set(['alipay',channel]),scopes:new Set(['platform:read','platform:write'])}
  const attached=await attachExistingAccountApplicationHost(settings)
  const books={
    [channel]:{captureId:'hold',cash:490000,shares:[
      {rowId:'row-0',holdingId:'holding',assetId:'asset',symbol,quantity:500,price:20,market:'SH'}]},
    alipay:{captureId:samplePortfolio,cash:3000,shares:[
      {rowId:sampleRow,holdingId:'fund-holding',assetId:sampleFund,symbol:'002611',bucket:'黄金',quantity:500,price:2,market:'CN'},
      {rowId:'demo-bond-row',holdingId:'demo-bond',assetId:'bond',symbol:'020045',bucket:'债券',quantity:4000,price:1,market:'CN'},
      {rowId:'demo-equity-row',holdingId:'demo-equity',assetId:'equity',symbol:'022430',bucket:'权益',quantity:2000,price:1,market:'CN'}]}
  }
  try{
    for(const [accountId,{captureId,cash,shares}] of Object.entries(books)){
      const ali=accountId==='alipay'
      const sourceRef='isolated-sample:'+accountId
      shares.forEach((h,i)=>{h.snapshotId=accountId+'-position-'+i})
      const sourceSetSha256=hash({shares,cash,asOf})
      const asCash=String(cash)
      const snapshotId=accountId+'-cut'
      const snapshot={schemaVersion:'fams.account-snapshot.v1',snapshotId,
        principalId:userId,accountId,accountGroup:accountId,currency:'CNY',asOf,recordedAt:now.toISOString(),sourceSetSha256,
        holdings:[],cash:{availableAmount:asCash,frozenAmount:'0',inTransitAmount:'0',asOf,sourceRef},
        pendingOrders:[],confirmedInputReceiptRef:null}
      const valuation={snapshotId,asOf,sourceRef,sourceSha256:sourceSetSha256,rows:[]}
      const labels=JSON.stringify(['账户:'+(ali?'支付宝':'同花顺')])
      for(const [rowIndex,h] of shares.entries()){
        const {rowId,assetId,holdingId,symbol,price,quantity,market,bucket}=h
        const marketValue=price*quantity
        const fields={symbol,accountId,marketValue,quantity,availableQuantity:quantity,sellableQuantity:quantity,frozenQuantity:0,currentPrice:price,avgCost:price}
        if(rowIndex!==0){
          await db.asset.create({data:{id:assetId,symbol,name:'样例·'+bucket,type:'fund',exchange:'CN'}})
          await db.screenshotCaptureRow.create({data:{id:rowId,captureId,rowType:'holding',rowIndex,assetId,
            status:'confirmed',confirmedAt:observed,fieldsJson:JSON.stringify(fields),importKey:'demo-'+symbol}})
        }else await db.screenshotCaptureRow.update({where:{id:rowId},data:{assetId,fieldsJson:JSON.stringify(fields)}})
        const data={quantity,marketValue,avgCost:price,currentPrice:price,costBasis:marketValue,unrealizedPnl:0}
        if(ali)await db.position.create({data:{id:holdingId,userId,assetId,labels,tags:JSON.stringify(['支付宝·'+bucket]),...data}})
        else await db.position.update({where:{id:holdingId},data:{labels,...data}})
        await db.positionSnapshot.create({data:{id:h.snapshotId,userId,assetId,positionId:holdingId,sourceCaptureId:captureId,
          quantity,avgCost:price,currentPrice:price,costBasis:marketValue,marketValue,capturedAt:observed}})
        snapshot.holdings.push({holdingId,version:1,assetId,symbol,market,currency:'CNY',quantity:String(quantity),
          sellableQuantity:String(quantity),frozenQuantity:'0',costAmount:String(marketValue),sourceRef:rowId,asOf})
        valuation.rows.push({holdingId,expectedHoldingVersion:1,assetId,market,currency:'CNY',marketValue:String(marketValue),
          observedAt:asOf,publishedAt:asOf,sourceSha256:hash(fields),cnyValue:String(marketValue),fxSourceRef:null})
      }
      const cashId=accountId+'-cash'
      await db.asset.create({data:{id:cashId,symbol:'CASH-'+(ali?'A':'B'),name:'样例·'+(ali?'支付宝':'券商')+'现金',type:'cash',currency:'CNY'}})
      await db.position.create({data:{id:cashId,userId,assetId:cashId,quantity:cash,avgCost:1,currentPrice:1,costBasis:cash,marketValue:cash,unrealizedPnl:0,
        labels,tags:JSON.stringify([ali?'支付宝·现金':'同花顺·现金'])}})
      for(const [kind,version,input] of [['Facts',0,snapshot],['Valuation',1,valuation]]){
        const submit=(action,payload,confirmation)=>attached.application.mutate(principal,{schemaVersion:'fams.account-command.v2',accountId,action,
          idempotencyKey:'exercise-'+action+'-'+accountId,payload,payloadSha256:hash(payload),
          expectedSnapshotVersion:version,expectedSliceVersion:version,confirmation})
        const draft=await submit('preview'+kind,input,null)
        const result=await submit('confirm'+kind,{draftId:draft.requiredConfirmation.draftId},
          {confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:sourceRef})
        say('books',{kind,accountId,status:result.status,snapshot:!!result.context?.snapshot,valued:!!result.context?.valuation})
      }
    }
  }finally{await attached.close()}
  return books
}
