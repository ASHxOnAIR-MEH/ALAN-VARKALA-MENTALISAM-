# Hum

Hum pairs one spectator browser with Alan Varkala’s performer controller. It runs on Node.js 22.15 or newer with no package installation.

## Run a rehearsal

In PowerShell from this folder, set `HUM_PASSWORD` to a private, unique passphrase of at least 16 characters and run `node server.mjs`. For song searches, also set `YOUTUBE_API_KEY` to a Google Cloud key with YouTube Data API v3 enabled. The controller accepts an exact YouTube video link for rehearsals without a key.

Open `http://localhost:8787/go` for the controller. After starting a performance, it shows the computer’s local network address for the spectator. To control the reveal from your phone, open that same address with `/go` added. The computer and both phones must be on the same network and the firewall must allow the server's port. If more than one local address appears, use the one for the network the phones share. Set `HUM_SPECTATOR_URL` to choose a single address, including its protocol and port if required.

1. Sign in and start a new performance.
2. On the spectator’s phone open `/` and tap **I’m ready**. Enter the displayed three-digit code on the controller and tap **Lock spectator**. The code confirms the specific phone and is separate from the permanent address.
3. Keep the spectator’s phone unlocked with the page open. Enter the song and artist on your phone and tap **Save & reveal**. The spectator page opens the selected video on YouTube. If playback requires a tap, ask the spectator to press Play.

## Put it online

### Vercel

Import this GitHub repository in Vercel and leave the root directory at the repository root. The included Vercel configuration serves the pages and routes API requests to the Node function. Connect an Upstash Redis database and set these project environment variables before deploying:

- `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for shared performance storage. Scope them to Production for the live show.
- `HUM_PASSWORD` for your private performer passphrase (at least 16 characters).
- `YOUTUBE_API_KEY` for automatic YouTube song search. You can still rehearse with a direct video URL.
- Optional `HUM_SPECTATOR_URL` for a shorter domain attached to the same project. Otherwise the controller displays the domain it is open on.

Deploy the main branch, open the production URL with `/go`, and add it to your home screen. Start a performance to see the spectator link. On an unsigned browser, check that the production root opens straight to Hum.

### Standalone Node host

Deploy `node server.mjs` to a Node web host as a single running instance. Set the two environment variables on the host and use the host-provided `PORT`. Attach a short domain you own and enable HTTPS. Set `HUM_SPECTATOR_URL` to its HTTPS address if you want the controller to display that short address even when you open the controller from another hostname. Give spectators the domain by itself and bookmark the `/go` address for the performer. On your phone, open `/go` in Safari or Chrome and use **Add to Home Screen** or **Install app** if offered. Use a strong random passphrase and keep it private.

The site supports one performance at a time. Sessions expire after 20 minutes and restart when the server restarts. Host it on an instance that stays running during shows.
