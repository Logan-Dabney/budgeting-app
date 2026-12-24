# Use it on your phone

The app is a web app you add to your Home Screen. It opens full screen with its own icon,
and can send notifications. Your phone needs to reach the server over **HTTPS**: Safari
won't install the app, send notifications or use Face ID over plain HTTP.

The simplest way is [Tailscale](https://tailscale.com) (free for personal use). It puts
your phone and server on a private network and gives the server an HTTPS address that
only your devices can open.

## Set up Tailscale

1. Install Tailscale on the server and sign in. On Windows:
   `winget install Tailscale.Tailscale`, then sign in from the tray icon.
2. The container listens on the server only (`127.0.0.1:8787`). Have Tailscale forward
   HTTPS to it:
   ```sh
   tailscale serve --bg 8787
   tailscale serve status    # shows the address, e.g. https://my-server.your-tailnet.ts.net
   ```
   If it asks you to enable HTTPS certificates, follow the link and run it again.
3. **Port 443 already in use?** If something else on the server (Nginx Proxy Manager,
   another web server) answers on that address, serve the app on its own port and add
   `:8443` to the address:
   ```sh
   tailscale serve reset
   tailscale serve --bg --https=8443 8787
   ```
4. Install Tailscale on your iPhone and sign in with the same account. Keep it connected
   whenever you use the app.

Don't use **Tailscale Funnel**: it puts the app on the public internet.

Optionally set `APP_ORIGIN` in `.env` to that address. Face ID keys are tied to the
address, so keep it the same once you've turned Face ID on.

## Add it to your Home Screen (iPhone)

1. Open the address in **Safari**.
2. Enter your passcode.
3. Tap **Share**, then **Add to Home Screen**.

Then, from the app's **Settings**:

- **Notifications**: needs iOS 16.4 or later and the app opened from the Home Screen icon.
- **Face ID**: unlock with Face ID instead of staying signed in on the phone.

Android works the same way in Chrome (**Add to Home screen**).

## Someone else's phone

Don't share your passcode: a phone signed in with it counts as you. Add them in Settings > People instead,
and they follow the steps above on their own phone with the name and starting passcode you gave them. Their
phone has to be able to reach the server too, so it needs Tailscale and access to it. A phone or browser
holds one person's Face ID.

## If you lose your phone

If the phone was someone's you added, set a new passcode for them in Settings > People. That ends their
sign-ins, Face ID and notifications at once, and they sign in again with the new passcode. If it was yours:

Change `APP_PASSCODE` in `.env` and run `docker compose up -d`. That signs out every device
signed in with the passcode, the lost phone included. In Settings > Face ID, remove the lost device and any key you don't recognise. In Settings > Alerts, turn off notifications on your other phones.
