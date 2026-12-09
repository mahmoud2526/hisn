# Hisn — changes

## Unreleased (Updates 21–22)
- Two editions from one codebase: Google Play (`play`) and GitHub (`github`, `com.hisn.app.advanced`).
- Moderation: a decision and its penalty are one transaction; urgent queue for sexual / contact / threat reports; small groups (2–3) can act on reports.
- Account deletion also deletes the Firebase sign-in account on the server, with retries.
- Daily counter «يوم في التعافي»: off by default, phone-local day, undo and stop.
- App Check verified in the Worker (off / monitor / enforce).
- Screen Guard: adaptive scanning (same screen skipped, bands only when unsure, backs off, slows down when hot).
