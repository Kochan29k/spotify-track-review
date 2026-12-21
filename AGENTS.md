# Project instructions — Spotify Track Review

Read [`docs/track-review-context.md`](docs/track-review-context.md) before making project changes. Keep API-checker documentation in `tools/spotify-api-checkup/README.md` up to date.

The canonical AntiCensor ↔ Track Review exchange contract is [`docs/integration-contract.md`](https://github.com/Kochan29k/spotify-anticensor-addons/blob/main/docs/integration-contract.md) in the AntiCensor repository. Exchange formats must follow that file; if any project-local documentation or implementation conflicts with it, the AntiCensor file is canonical. Read it for integration work, but do not modify it from this project.

## Strict project boundary

Files belonging to the neighboring AntiCensor project may be read for format and behavior comparison, but must not be changed without the user's explicit confirmation. Any proposed neighboring-project change must include a detailed description of **what** would change, **why** it is needed, and **why** that approach is appropriate. Do not modify the local AntiCensor checkout from this project without that confirmation.

Keep API credentials, `.env`, checker results/checkpoints, and private review data out of Git. Do not treat checker confidence as human verification, and do not write exports directly into AntiCensor data.
