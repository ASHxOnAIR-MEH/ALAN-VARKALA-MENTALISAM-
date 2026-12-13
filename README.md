# Hum

Hum pairs a performer and a spectator for a YouTube song reveal.

1. Open Hum and choose **Performer** to get a four-digit code.
2. On the other phone, open the displayed spectator link, select **Spectator**, and enter the code.
3. Keep the spectator page open. On the performer screen, enter the song and artist and choose **Save & reveal**. The spectator phone opens the result on YouTube. Playback may require a tap.

Use **Add to Home Screen** from the hosted landing page to install Hum. The same page offers both roles. Each room accepts one spectator and expires after 20 minutes.

## Vercel

Import this repository from GitHub and deploy the main branch. Connect Upstash Redis and set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for Production so both devices share the same room. Set `YOUTUBE_API_KEY` for song searches. You can rehearse with an exact YouTube video link without the API key. Redeploy after changing environment variables.

The performer screen shows the current site address by default. Set `HUM_SPECTATOR_URL` to display a shorter domain attached to the same project.

## Local rehearsal

Run `npm start` with Node.js 22.15 or newer and open `http://localhost:8787/`. For a two-phone rehearsal, connect both phones and the computer to the same Wi-Fi and allow access to port 8787. Open the computer's local network address on both phones. The local server can hold rooms in memory.
