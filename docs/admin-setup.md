# AACM admin dashboard: setup and use

Admins open **https://aacm-admin-sign-in.eoforid.workers.dev** (chicagoasanteman.org/admin/ sends them
there), type their email address and enter the 6-digit code they are sent. Only addresses on the admin
list get in. They can then upload gallery photos, edit events, chiefs and queens, and change the
donation link, newsletter address and contact details. Each Publish goes live in about a minute.

## How it fits together
- **Cloudflare Access** (free for up to 50 people) asks for the email and sends the code.
- **The gateway** (`tools/oauth-worker/worker.js`, a Cloudflare Worker) serves the dashboard and publishes
  each change to the website's GitHub repository with one stored key, recording the admin's email.
  It can only change the four files in `src/data/` and add `.jpg` photos.
- **The dashboard** (`admin/index.html`, `admin.css`, `admin.js`) is kept in this repository; the gateway
  fetches it from the live site.
- **A GitHub Action** (`.github/workflows/build.yml`) rebuilds the pages after each change.

## One-time setup

### 1. Make the GitHub key
1. On GitHub (as `eoforidanso`): Settings > Developer settings > Personal access tokens > **Fine-grained tokens** >
   Generate new token.
2. Name `AACM admin gateway`. Expiration: 1 year (put a reminder in your calendar to renew it).
3. Repository access: **Only select repositories** > `asantemanchicago`.
4. Permissions > Repository permissions: **Contents: Read and write**, **Actions: Read-only**.
5. Generate and copy the token (shown once). It goes only into Cloudflare.

### 2. Turn on email codes for the gateway
1. Cloudflare > Workers & Pages > `aacm-admin-sign-in` > **Settings** > **Domains & Routes**.
2. On the `workers.dev` row, turn on **Cloudflare Access** (if Cloudflare asks you to set up Zero Trust first,
   pick a team name such as `aacm` and the **Free** plan).
3. Copy the two values Cloudflare shows for this Access application: the **team domain**
   (like `aacm.cloudflareaccess.com`) and the **Application Audience (AUD) Tag**. (Also found under
   Zero Trust > Access > Applications > the app > Overview.)
4. In Zero Trust > Access > Applications > the app > **Policies**, edit the policy: Action **Allow**,
   Include **Emails**, and add each admin's email address. This is the admin list.

### 3. Give the gateway its settings
Cloudflare > `aacm-admin-sign-in` > Settings > Variables and Secrets:
- `GITHUB_TOKEN`: the token from step 1, ticked **Secret**.
- `ACCESS_TEAM_DOMAIN`: the team domain, for example `aacm.cloudflareaccess.com`.
- `ACCESS_AUD`: the AUD tag.
- Delete `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `SITE_ORIGIN` (no longer used).

### 4. Put the new gateway code in
Edit code > replace everything with `tools/oauth-worker/worker.js` > Deploy.

### 5. (Optional) Remove the old GitHub sign-in app
GitHub > Settings > Developer settings > OAuth Apps > `AACM admin` > Delete application.

## Adding or removing an admin
Zero Trust > Access > Applications > the app > Policies > edit the Emails list. No GitHub account needed.

## Using it
1. Open the admin address, enter your email, then the code from your inbox.
2. **Overview** shows the counts, quick actions and whether the last website update went live.
3. Pick a section: **Gallery photos**, **Events**, **Chiefs & officers**, **Site settings**.
4. Make the changes and press **Publish** in the bar at the bottom.

To try the dashboard without publishing, run the site locally and open `/admin/?demo` on `127.0.0.1`.

Notes for admins:
- Photos: any JPG or PNG; they are resized automatically. Always fill in "What the photo shows".
- Chiefs and queens: the order in the list is the order on the page. Portraits should be taller than wide.
- Every Publish goes live straight away. Every change is kept on GitHub with the admin's email, so the
  site owner can restore any earlier version.
- The donation link and Mailchimp address must start with `https://`.
- Page text that is not in a list (History, About and so on) is not edited here; ask the site owner.
