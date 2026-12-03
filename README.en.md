<p align="center">
  <img src="docs/logo.png" alt="SonosPulse" width="360">
</p>

<p align="center"><b>A modern controller for Sonos S1 – Spotify Connect, YouTube Music Cast, real room groups.</b></p>

<p align="center">
  <a href="https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fnateohenke2009-png%2Fsonospulse">
    <img src="https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg" alt="Add to Home Assistant">
  </a>
</p>

<p align="center"><a href="README.md">Deutsch</a> · <a href="sonospulse/DOCS.md">Guide (German)</a> · <a href="docs/TECHNIK.md">Technical notes (German)</a></p>

<p align="center">
  <img src="docs/screenshot-desktop.png" alt="SonosPulse dashboard" width="820">
</p>

---

Your old **Sonos S1** speakers no longer get new features. SonosPulse brings them back:

- **Spotify & YouTube Music** straight from the official apps – SonosPulse shows up there like a speaker.
- **Every room on its own or grouped** – real Sonos groups, no dropouts.
- **A clean app** for phone, tablet and PC – house view, scenes, sleep timer, lyrics.
- **Home Assistant**: every room as a media player for your own automations.

> The app itself is in German for now.

## Install – 3 steps

You need **Home Assistant OS** on a normal PC/mini PC or a **Raspberry Pi 4/5**, **Home Assistant Green**
or **Yellow** – in the same network as your Sonos speakers.

1. Click **"Add to Home Assistant"** above → **Add**.
2. Pick **SonosPulse** → **Install** → **Start** → turn on **Show in sidebar**.
3. Open **SonosPulse** in the sidebar. A short assistant shows your rooms, how Spotify and YouTube work
   and a QR code for your phone.

Done – nothing to configure. **No Home Assistant?** Run it with Docker on a Linux PC, Raspberry Pi or NAS:
`cp .env.example .env && docker compose up -d` (Raspberry Pi: `SONOSPULSE_ARCH=aarch64` in `.env`).

## Good to know

- **Spotify** needs Premium. **YouTube Music** casting works right away; your own mixes inside SonosPulse need
  a one-time login (upload a cookies.txt file, explained in the app).
- **New speakers** and stereo pairs are still set up once in the Sonos S1 app.
- **Sonos S1 only.** S2 systems have the official app.
- Private hobby project, not affiliated with Sonos, Spotify or Google. Everything runs at your home, no cloud.
  See [privacy](PRIVACY.md).
