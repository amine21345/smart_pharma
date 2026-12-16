# Later: supply-chain platform (V4, not scheduled)

Long-term direction, not a commitment. Each item needs real data from participating pharmacies, and the legal checks below, before it's worth building.

## Ideas
- **Wholesaler portal:** wholesalers receive POs directly, confirm quantities and delivery dates, and publish their catalog and prices (replaces the email/phone step after "Mark as sent")
- **Regional demand trends:** aggregated, anonymized demand per region and ATC category across consenting pharmacies
- **Shortage early warning:** many pharmacies' stockout risk rising for the same product at the same time → warn pharmacies and wholesalers
- **Wholesaler demand planning:** give wholesalers the aggregated forecasts of their customers
- **Procurement optimization:** choose supplier, quantity and timing across a network (a solver over the phase 13 constraints: price, MOQ, lead time, expiry), not another ML model

## Prerequisites
- Real sales and replenishment outcomes from pharmacies, with written permission. The Kaggle data (8 categories, one pharmacy) can't validate any of this.
- Before onboarding real pharmacies in Tunisia: check pharmaceutical regulations, personal-data protection rules (customer and staff data, cross-border hosting) and pharmacists' professional requirements.
- Scope stays inventory and procurement: no diagnosis or treatment recommendations.

## Architecture changes only when measured
Object storage (invoices), model versioning and monitoring, Redis caching, separate ML workers, backups/monitoring/CI. None of these are needed for the demo; add each one when a measured limit requires it. The current stack (NestJS + Next.js + FastAPI ml-service + Postgres) stays. No rewrite.
