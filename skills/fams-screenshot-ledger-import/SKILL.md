---
name: fams-screenshot-ledger-import
description: Extract FAMS holdings, trades, or external order observations from an attached broker screenshot through a preview-and-confirm ledger workflow.
---

# FAMS Screenshot Ledger Import

Work only from information visibly present in the supplied screenshot. Do not infer hidden quantities, prices, dates, symbols, or order status.

## Default for Tonghuashun: Host Vision First

When the user attaches Tonghuashun screenshots, use the host terminal's multimodal attachment understanding to read them before handing structured observations to the volatility workflow. FAMS validates the observations, prepares the preview, reconciles confirmed facts, and runs the workflow through its authorized entry. Do not require a separate human typist, Windows OCR, or the FAMS ChatBox vision endpoint when host vision is available.

## Workflow

1. Read the attached images in the host. Prepare `holding`, `trade`, or `order` rows using the field names in `capture.apply_extraction`, with per-field confidence and overall confidence from 0 to 1. Include the source image reference, observed time and its precision, and which pages or time ranges are covered. Keep conditional orders separate from ordinary orders. A user's explicit zero ordinary orders statement does not imply zero conditional orders or zero trades.
2. Hand off through the authorized FAMS capture path. Reuse the original private capture when valid; otherwise, where authorized, call `capture.upload_screenshot` to private-save the actual PNG, JPEG, or WebP bytes. Bind the structured rows to that source. Do not report a successful FAMS capture from host recognition alone.
3. Call `capture.apply_extraction`, then `capture.get_preview` where these steps are authorized. Show low-confidence, missing-field, unmatched-asset, duplicate, and before/after differences clearly. If the live capture entry is unavailable, retain the authorized source and observations and report the exact unavailable FAMS step; do not switch to manual transcription or remote vision as a prerequisite, fabricate a receipt, or bypass protections.
4. When the user corrects or rejects a row, call `capture.update_row` with `correctedBy`; fetch the new preview and verify that validation and asset matching ran again.
5. Stop at preview until the user explicitly confirms the rows. Confirmation must identify the human and invoke `capture.confirm_rows` only for the approved row IDs.

Holdings absent from the screenshot are a difference warning only. Never close, reduce, or delete them. `order` rows become external-order observations for grid conflict checks; they are not new broker orders. Do not use `create_transaction` as a shortcut around capture confirmation.

Keep images and row details in the authorized private workflow; public handoff receipts should contain only identifiers, counts, coverage, and status. If the FAMS ChatBox vision endpoint is used instead of the host's attached-image understanding, obtain explicit consent for that single upload before sending the image to the configured vision model.
