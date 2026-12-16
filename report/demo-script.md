# Live demo script (about 14 minutes; steps 1–12 alone make a 10-minute cut)

One story: **"Demo Pharmacy (example data)"**, built from the Kaggle history, plus a smaller **"Demo Branch (example data)"** in the same organization for steps 13–14. Say "example data" once at the start. The stock, batches, expiry dates and prices are generated. Only the sales history is real.

## Demo accounts

All `@demo.local` accounts are created by `pnpm db:seed` when `SEED_PASSWORD` is set, all with that password. Use them on screen, not your own account.

| Account | Role |
|---|---|
| `owner@demo.local` | owner of Demo Pharmacy and Demo Branch, org admin of "Demo Group (example data)" |
| `pharmacist@demo.local` | pharmacist in both locations |
| `staff@demo.local` | staff at Demo Pharmacy |
| `orgviewer@demo.local` | read-only org viewer (plus staff at Demo Branch) |

What each role can do, as relevant to the demo: anyone can receive stock, sell, refresh forecasts and accept suggestions. Owner/pharmacist can send orders, start and approve counts, and write off stock. Only the owner can void sales, see the audit log and manage the team. Reports are for owner and pharmacist.

## The day before

```bash
cd backend && docker compose up -d db mailpit && pnpm db:migrate
SEED_PASSWORD=demo-pass-2026 pnpm db:seed   # rebuilds both demo locations + the org so history ends *yesterday*
# backend/.env needs SMTP_URL=smtp://127.0.0.1:1025 so mails land in Mailpit (http://127.0.0.1:8025)
cd ../ml-service && uv run uvicorn ml_service.main:app --port 8000 --env-file .env
cd ../backend && pnpm start:dev                 # :3001
cd ../frontend && pnpm dev                       # :3000
```

- Log in as owner, open **Replenishment**, click **Refresh forecasts** (it should report 8 refreshed), then switch to **Demo Branch** and refresh there too: transfer suggestions only appear once *both* locations have forecasts. Check that the **Model** page loads.
- As owner, open **Email digest** on the dashboard and opt in, so step 16 has a recipient.
- The seed sets up one medicine per alert state: **M01AB** expired batch on the shelf, **M01AE** expiring in about 20 days, **N05B** below its minimum, **R06** out of stock. N02BE has the longest history and the most sales, so it is the forecast example.
- Use three browser profiles (or one normal and two private windows), one per account, so you can switch accounts without logging out.

## Script

| # | Time | Account | Screen | Do | Say |
|---|---|---|---|---|---|
| 1 | 0:00 | owner | `/login` → Dashboard | Log in. Point at the pharmacy switcher and the role badge. | Three repos, JWT in an httpOnly cookie, every call checked against pharmacy membership ([architecture](architecture.md)). |
| 2 | 0:45 | owner | Dashboard `/` | Show the stat cards and the alert list: M01AB expired, R06 out of stock, M01AE expiring, N05B low. | Plain rules first, no ML: stock lives on batches, and expired or recalled batches don't count as stock. |
| 3 | 1:30 | pharmacist | Inventory → **R06** | **Receive stock**: batch number, expiry a year out, quantity 60, unit cost. The red badge turns green, and the movement appears in the history. | Every stock change is a movement in the same transaction, so stock always equals the sum of its movements. |
| 4 | 2:30 | staff | **POS** `/pos` | **Open till** (float 50). Scan or search N02BE and add 2, add R06. **Checkout**: split the payment between cash and card, enter the cash given, see the change. **Print receipt**. | Stock leaves first-expiry-first (FEFO). The receipt number has no gaps. Staff discounts are capped (10 % by default). |
| 5 | 3:45 | owner | Dashboard | Refresh: sales today, the R06 alert is gone. | |
| 6 | 4:15 | owner | Inventory → **N02BE** → Demand forecast | Show the 7/14/30-day forecast, the shaded p10–p90 band and **Why this forecast?** (top 3 drivers in units). Then open **Model**: the 2019 table. | Ridge beats the baselines on 2019: macro WAPE 0.265 / 0.237 / 0.218 against the best baseline's 0.297 / 0.274 / 0.233. The 30-day range is too narrow (67.7 % coverage against a target of 80 %), and the Model page says so ([ml](ml.md)). |
| 7 | 5:30 | pharmacist | **Replenishment** | Open **Why?** on N05B: forecast over the lead time + safety stock − usable stock − on order. **Accept**, change the quantity, choose a supplier, **Add to draft order**. The suggestion drops to 0. Dismiss one other suggestion. | Plain arithmetic on top of the forecast. A person decides, and nothing is ordered automatically ([safety](safety.md)). |
| 8 | 6:30 | pharmacist | **Orders** → the draft | **Mark as sent**. Then **Receive**: batch number, expiry, received quantity (it may differ from the ordered quantity). N05B stock goes up and its stockout date moves out. | Receiving goes through the same inventory service, in one transaction. |
| 9 | 7:15 | pharmacist → staff → pharmacist | Inventory → **Stock counts** | Pharmacist: **New count** → **Start counting**. Staff: enter counts, one of them 2 units short. The expected quantity is hidden from staff. Pharmacist: **Review differences** → **Approve count**. | Blind count. Each line is snapshotted when counted, so sales during the count aren't recorded as losses. |
| 10 | 8:15 | owner | Inventory | **Write off expired**: the M01AB expired batch goes to 0 with an `expire` movement. | Every loss has a reason category. |
| 11 | 8:45 | owner | **Reports** → **Audit** | Reports: sales and margin for this month, losses (the count difference and the write-off), CSV export. Audit: the write-off, the count approval and the order send/receive, each with who and when. | |
| 12 | 9:30 | owner | Dashboard → **Worth checking** | Click **Run check**, open one flag, read its reason, mark it **checked** with a note, or **dismissed**. The flagged week shows amber on the medicine's sales chart. | Anomalies are prompts to check, never proof. Staff can see flags but only owner/pharmacist resolve them. |
| 13 | 10:00 | pharmacist | **Replenishment** (Demo Pharmacy) | R06/N05B show **Transfer N from Demo Branch**. Open **Why?**, then **Request transfer**. Switch to Demo Branch → **Orders** → Transfers → **Ship**. Switch back → **Receive**: R06 stock goes up. | Moving stock within the group comes before buying more. Out at "shipped", in at "received", each half in one transaction and audited in both pharmacies. |
| 14 | 11:00 | owner | **Organization** | The locations side by side, network totals and forecast. **Group order**: combine both locations' drafts, pick the lead, then on the order **Mark as sent** → **Receive**: batches land in each pharmacy. | Group purchasing. A pharmacy can't leave the group while a group order still delivers to it. |
| 15 | 12:00 | pharmacist | **Orders** → a sent order → **Scan or import delivery** | Scan a pack (GS1 DataMatrix) or load the supplier CSV, or **Read invoice** from a PDF/photo. Lines fill in; doubtful fields are amber; tick each line, **Receive**. | OCR is a pretrained model (RapidOCR), always with a person checking every line ([ml](ml.md)). |
| 16 | 12:45 | owner | Dashboard → **Nightly jobs** → **Run now**, then Mailpit | Four jobs run: forecasts, anomaly check, live accuracy, email digest. Open http://127.0.0.1:8025: the digest. From a POS receipt, **Email receipt** arrives there too. | The same jobs run every night at 02:00. Mail goes to a local test inbox: no real mail provider. |
| 17 | 13:30 | | | Close. | Limits: category totals not products, no stock data in the training set, the branch is scaled example data, and the Indonesia pharmacy is baseline-only. |

### If something goes wrong
- **ml-service is down during step 6:** that's fine, and it is a feature. The saved forecast stays on the page with an "unavailable" notice. Say so and move on.
- **There are no suggestions in step 7:** the forecasts weren't refreshed. Click **Refresh forecasts** (it takes under a second for 8 medicines).
- **No transfer suggestion in step 13:** Demo Branch has no forecasts yet. Switch to it, **Refresh forecasts**, switch back.
- **No mail in step 16:** `SMTP_URL` isn't in `backend/.env` (then mails are only logged), or Mailpit isn't running (`docker compose up -d mailpit`).
- **POS refuses the sale in step 4:** the till isn't open for that user, or the medicine has no price.

### Optional extras (if time allows)
- Switch to "Demo Pharmacy Indonesia (example data)": a forecast there is labelled as the 7-day-average baseline, because one year of history is shorter than the 455 days the model needs.
- Wrong pharmacy: owner of pharmacy A calling pharmacy B → 403 (covered by e2e tests).

## Backup video checklist

- [ ] Re-seed the day before (`SEED_PASSWORD=… pnpm db:seed`) so the history ends yesterday, then **Refresh forecasts** in *both* locations.
- [ ] All four processes are running: db, ml-service, backend, frontend. `GET http://localhost:8000/health` lists 3 model versions.
- [ ] Three browser profiles, logged in as owner, pharmacist and staff. Zoom 110–125 %, browser at 1920×1080, notifications off.
- [ ] No secrets on screen: no `.env`, no terminal showing `JWT_SECRET` or `ML_API_KEY`, no real email addresses other than the demo ones.
- [ ] Record the steps above in order. One take per step is fine; cut them together afterwards.
- [ ] Show the "Example data" label at least once.
- [ ] Optional: record the ml-service-down fallback (stop uvicorn, regenerate the forecast, show the stale notice).
- [ ] Target length 10 minutes or less. Export as 1080p MP4 and check the audio.
- [ ] Keep the file somewhere reachable offline, as well as a cloud link, and note the link in `report/README.md`.
- [ ] Afterwards, re-seed so that the live demo starts from the same state.
