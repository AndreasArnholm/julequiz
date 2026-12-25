# Hosting at julequiz.arnholm.org

Push to `main` → GitHub runs the tests → a new image is published → the server fetches it on the next full hour.
In a hurry? Run `sudo systemctl start julequiz-update` on the server.
The server only makes outgoing connections, so GitHub has no access to the home network. A new version waits
while a game is being played, and the previous version comes back if the new one does not start.

## Set up the server (once)

Needs Linux with systemd, Docker and the compose plugin.

1. Wait until the first run under **Actions** on GitHub is green. Then make the image public: your GitHub profile →
   **Packages** → **julequiz** → **Package settings** → **Change visibility**.
2. On the server:

   ```sh
   git clone https://github.com/AndreasArnholm/julequiz.git
   sudo bash julequiz/deploy/install.sh
   ```

3. Add this to the Caddyfile and reload Caddy:

   ```
   julequiz.arnholm.org {
       reverse_proxy 127.0.0.1:3000
   }
   ```

   If Caddy itself runs in Docker, `127.0.0.1` is the Caddy container. Connect the two instead with
   `docker network connect julequiz_default <caddy container>` and use `reverse_proxy julequiz:3000`.

If port 3000 is taken, add `QUIZ_PORT=3010` to `/opt/julequiz/.env` and use that port in the Caddyfile.

## Playing

Open <https://julequiz.arnholm.org/tv> in Edge on the PC connected to the TV, and enter the code from
`/opt/julequiz/.env`. The PC remembers it for 30 days. Phones scan the QR code and can use any network.

## Good to know

- Log: `journalctl -u julequiz-update` (updates) and `docker compose -f /opt/julequiz/compose.yml logs` (the quiz).
- Update right away: `sudo systemctl start julequiz-update`
- Is a new version held back by a forgotten game? Press **Nytt spill** on the TV screen.
- New code for the TV screen: change `HOST_CODE` in `/opt/julequiz/.env` (at least 10 characters), then
  `cd /opt/julequiz && sudo docker compose up -d`.
- Changes to the files in `deploy/` are not fetched automatically. Run `git pull` and `install.sh` again.
