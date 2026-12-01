# AgileFlow

AgileFlow is a self-hosted sprint workspace with a Kanban board, evidence-based reviews, weighted proposals, and a separate read-only coordinator portal. One running instance represents a single shared team workspace and connects to one GitHub repository. The directory can record additional teams and projects for planning metadata.

## Run locally

Install Node.js 24.16 or later with npm. Extract the ZIP, open a terminal in the `agileflow` directory, and run:

```sh
npm ci
npm run build
npm start
```

Open **http://127.0.0.1:5173** and create the first administrator with a password of at least 12 characters. For source development, run `npm run dev` in place of the build and start commands. A production build is included in the ZIP and `npm ci` installs the server dependencies.

The application creates `data/workspace.sqlite`, `data/keys.json`, and `data/attachments/` on first launch. Preserve all three for a restore. Stop the app before copying the data directory, or take a consistent SQLite backup. A fresh data directory starts a new workspace with a new administrator setup. Keep the data directory private and outside version control.

Optional environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address. Expose only behind a configured HTTPS proxy if sharing remotely. |
| `PORT` | `5173` | Single frontend, API, and WebSocket port. |
| `AGILEFLOW_DATA` | `data` | Database, keys, and private attachment directory. |
| `AGILEFLOW_ORIGIN` | Current request host | Explicit additional allowed origin for a controlled deployment. |
| `AGILEFLOW_ALERT_DAYS` | `3` | Age threshold for stuck tickets and member inactivity. |
| `AGILEFLOW_WEBHOOK_SECRET` | Disabled | Optional GitHub HMAC secret for signed push and PR webhooks. |

## Present the demo

1. Sign in as admin, open **Directory**, and create a team and optional project and epic. Projects are labels within this workspace.
2. Select **Invite member** and generate a COORD link. Copy it to an incognito window or use **Open in new tab**. Register with a separate email. The link shows its expiry and can only be accepted once. Repeat for DEV and QA with different accounts. On the same machine, keep the exact host and port shown in the link. Sessions are per tab, so the administrator can stay signed in.
3. Create and start a sprint. On the team board, create a ticket with an assignee, QA reviewer, and hour estimate. Open the coordinator overview in the other session. Watch the ticket counts and effort chart update while the board changes.
4. Move the ticket to **In progress**, open its discussion or evidence tabs, and add a comment, attachment, subtask, or work log. Request **In review**. In QA's **Reviews** page, approve or reject the request. To approve completion, add a work log, complete every subtask, sync matching evidence from the shared repository, and submit the **Done** request to QA.
5. Close the sprint as lead or admin. Choose the backlog or a planned destination for incomplete tickets. A 12-hour ticket with 8 logged hours carries 4 hours forward and keeps the previous logs. Enter a retrospective, seal the sprint, and verify the seal.
6. Submit a scope proposal as DEV, QA, or LEAD. Use eligible team accounts for weighted voting and the coordinator's **Formal decisions** page for approval or rejection. Open **Audit & reports** to filter or export the activity.

## Connect the demo repository

Create a GitHub fine-grained personal access token with access to **only the shared repository** and grant **Contents → Read-only** and **Pull requests → Read-only**. GitHub may require approval for an organization-owned repository. Use the administrator or lead's **GitHub connection** page to enter its owner, repository name, and token and then select **Sync now**.

AgileFlow encrypts the token on the server and polls GitHub with GET requests. It checks up to 100 recent default-branch commits and 100 recently updated pull requests every five minutes. Include the ticket key in a commit message, PR title, or PR branch. For example:

```sh
git commit -m "AF-12 Implement login API"
git push
```

Use the actual ticket key shown on the board. Set each member's GitHub username in **Account** to attribute evidence. The evidence page shows unmatched activity and the last successful sync. GitHub polling does not require write permissions. The optional signed webhook can ingest push and pull request events when configured.

## Tests

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

On systems with Chromium installed, set `CHROMIUM_EXECUTABLE` to its executable before the browser command. Integration tests and Chromium tests use separate temporary databases and create their own accounts. No PAT is needed for the tests. The integration test injects a GitHub transport and checks permissions, ticket matching, deduplication, and evidence-gated review approval.

## Scope and implementation decisions

- The supplied DOCX is the specification. Its referenced v3 source ZIP was unavailable. This standalone build uses React, Vite, Node.js, Express, and SQLite in place of the Spring Boot/JPA/PostgreSQL/H2 stack. It serves the frontend, REST API, and STOMP WebSocket endpoint from one origin.
- The coordinator has dedicated overview, sprint, ticket explorer, contribution, and audit views protected in the API. The formal decision page is a separate governance action. Roles are workspace-wide. Teams and projects are directory metadata. Use one instance per independently isolated team.
- Attachments use private local disk storage with size and type checks. Approved file types are PDF, PNG, JPEG, and UTF-8 text, CSV, and Markdown. Invitations are shared manually. Alerts use in-app notifications.
- Work entries from prior allocations remain in ticket and contribution history. The dashboard's logged and remaining hours reflect the current allocation. Empty scopes display completion as unavailable. Dashboard synchronization is event-driven, while GitHub sync is scheduled.
- Proposal voter eligibility and weights are captured when a proposal is created. Voting and formal decisions stop when the proposal resolves. Early rejection follows the submitted specification. HMAC attestations are server attestations, and SHA-256 verifies the stored sprint snapshot. A privileged operator with full data and key access can rewrite the records.
- The approved-change Git hook or protected-branch policy is a future option. The demo has no GitHub write or pre-commit enforcement. Private repository access with your PAT, production deployment, and the LAN performance target need validation in the intended environment.
