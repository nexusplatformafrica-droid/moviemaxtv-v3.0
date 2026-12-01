# MOVIE MAX Broadcaster v3.0 (no setup, self-repairing)

Opens your MOVIE MAX `/output` page (https://moviemaxtv.luofilm.site/output)
in a hidden browser (picture + on-screen graphics + sound) and sends it 24/7 to HostHerb.
Viewers watch:

- HLS: https://watch.hostherb.com/movie-max-d8cd/index.m3u8
- Player: https://watch.hostherb.com/player/movie-max-d8cd/

The HostHerb server address, stream key and output page are built in - nothing to configure.

## New in v3.0 - self-repairing
- **Fixes the endless "server already running" / "sound could not start" loop:** after a crash the
  old virtual screen and sound were still running, so every restart failed. Each start now clears
  all leftovers first, and a stop kills every part (browser, screen, sound, FFmpeg) together.
- **Checks HostHerb itself every 30 seconds:** if no new video reaches the watch link for 4 minutes,
  or nothing is sending for 4 minutes, everything restarts from scratch.
- **Fresh container as last resort:** after 4 failed restarts in a row it exits, and Railway
  (restart policy ALWAYS) starts a brand-new container.
- `/health` now shows when HostHerb last received new video.

## New in v2.9
- **Nothing to configure:** the HostHerb address, stream key and output page are fixed inside the
  files. Railway variables named `OUTPUT_URL`, `RTMP_URL`, `STREAM_KEY`, `WATCH_URL` or `PLAYER_URL`
  are ignored, so an old saved value can no longer break the broadcast. Just deploy.
- Keep the GitHub repository **private** - the stream key is inside `start-broadcast.sh`.

## New in v2.4
- Captures the new station website **https://moviemaxtv.luofilm.site/output**.
  If an `OUTPUT_URL` variable is set in Railway, delete it or change it to this address.

## New in v2.3
- **Crash watchdog:** if the page crashes ("Aw, Snap!"), freezes or fails to load, the browser is
  reopened within seconds instead of streaming the error screen.
- Uses less memory, and refreshes the page every 6 hours to stay light (`RELOAD_HOURS`, 0 = never).

"Aw, Snap! Error code 9" means the server ran out of memory. The browser + video + encoder need
about **1.5-2 GB of memory**. Small free plans (around 0.5 GB) will keep crashing.

## Option A - Oracle Cloud "Always Free" (recommended, free 24/7)
Oracle gives a free server with up to 4 CPUs and 24 GB memory that never sleeps.
1. Sign up at https://www.oracle.com/cloud/free/ (a card is asked to verify you; Always Free items are not charged).
2. Open **Cloud Shell** (the `>_` button at the top of the Oracle console) and run:
   `ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 && cat ~/.ssh/id_ed25519.pub`
   Copy the line it prints.
3. **Compute -> Instances -> Create instance**: Image **Ubuntu**, Shape **Ampere VM.Standard.A1.Flex**
   with **2 OCPU and 12 GB memory**. Under SSH keys choose **Paste public keys** and paste the line. Create.
4. When it is Running, copy its **Public IP** and in Cloud Shell run:
   `ssh ubuntu@PUBLIC_IP`
5. On the server run (use your own GitHub repository address):
   ```
   git clone https://github.com/YOUR-NAME/YOUR-REPO.git moviemax && cd moviemax && bash oracle-install.sh
   ```
6. Done. It keeps sending even after the server restarts. To update later:
   `cd moviemax && git pull && bash oracle-install.sh`

Only run ONE sender at a time - stop the Railway service once Oracle is sending.

## Option B - Railway
Replace the files in your Railway GitHub repository with these and push. In the service
**Settings -> Resources** give it at least **2 GB memory** (needs the paid Hobby plan; the free plan's
memory is too small for video).

## Optional settings (environment variables)
- `SCREEN_WIDTH`, `SCREEN_HEIGHT`, `FPS`, `VIDEO_BITRATE`, `AUDIO_BITRATE`
- `X264_PRESET` (default `veryfast`; use `ultrafast` on weak servers), `RELOAD_HOURS` (default 6)
