# Turn on "Continue with Google" (about 5 minutes, free)

The code is already in the site. It stays hidden until you give the server a **Google Client ID**.
Until then, nothing breaks: email + password keeps working exactly as before.

## 1. Create the Client ID

1. Go to <https://console.cloud.google.com/> and sign in with the Google account that owns the store.
2. Top bar → project picker → **New project** → name it `Will's Tech Store` → Create.
3. Left menu → **APIs & Services → OAuth consent screen** (Google may call it **Google Auth Platform**).
   - User type: **External**.
   - App name: `Will's Tech Store`. Support email: your store email. Developer contact: your email.
   - Save. Then **Publish app** (move from *Testing* to *In production*). If you skip this, only the test users you list can sign in.
   - You only use the basic profile + email, so Google does not need to review the app.
4. Left menu → **Credentials → Create credentials → OAuth client ID**.
   - Application type: **Web application**. Name: `Website`.
   - **Authorized JavaScript origins** (add each one exactly, no trailing slash):
     - `https://willstech.store`
     - `https://www.willstech.store` (only if you use it)
     - `http://localhost:4000` (only for testing on your own computer)
   - Leave **Authorized redirect URIs** empty. This sign-in does not use redirects.
   - Create. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`).
   - You will see a *client secret*. **You do not need it and should not paste it anywhere.**

## 2. Give it to the server

- **On your computer:** open `backend/.env` and set `GOOGLE_CLIENT_ID=your-id.apps.googleusercontent.com`, then restart.
- **On Railway (live site):** project → your service → **Variables** → add `GOOGLE_CLIENT_ID` with the same value. Railway redeploys by itself.

Open `/login`. You should see the Google button above the email form. If you don't, see the checklist below.

## 3. Things that catch people out

| Symptom | Cause |
| --- | --- |
| No Google button at all | `GOOGLE_CLIENT_ID` is empty or the server was not restarted. Check `https://your-site/api/auth/config`: it should show your ID, not `null`. |
| Button shows, popup says *"origin_mismatch"* or *"Not a valid origin"* | The exact address in the browser is not in **Authorized JavaScript origins** (check `http` vs `https`, `www` vs none, and the port). Changes can take a few minutes. |
| Only you can sign in | The consent screen is still in *Testing*. Click **Publish app**. |
| "Google could not confirm your sign-in" | The Client ID on the server differs from the one the page uses (e.g. a typo or a different Google project). |

## How it behaves

- Google verifies the person's email, so Google accounts show **Verified by Google** in Admin → User accounts.
- The server checks every Google sign-in with Google itself (signature, expiry, that it was issued for *your* Client ID, and that the email is verified). The browser's word is never trusted.
- If someone already has an email + password account with the same address, signing in with Google links to it. If that old account's email was **never verified**, its password is removed at the same moment. This stops someone from pre-registering another person's email and keeping access. The real owner can still sign in with Google, or use "Forgot password".
- The store owner account can **never** sign in with Google. Admins always use `/admin/login`.
- A blocked person cannot sign in by any route, and is signed out within seconds.
