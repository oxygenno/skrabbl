# SKRABBL
1. Install Node.js 18 or newer (https://nodejs.org).
2. In this folder: `node server.js` (no npm install needed).
3. Open http://localhost:3000. Do not open index.html by double-clicking it.

## Test on one computer
Press "Create Private Room", then open the copied invite link in a second window and press Join.
Press Start! once 2 players are in. Keep to 5 tabs or fewer per browser (browser connection limit);
use a second browser for more players.

## Files
- server.js  web server, room codes, live connection
- room.js    game rules, timer, scoring
- words.js   word lists
- public/    index.html, style.css, client.js

## Invite links
- Same Wi-Fi: the copied link uses this computer's network address, so friends can just open it.
  Keep the server running. If Windows asks, allow Node.js on private networks.
- If the link uses the wrong address, or friends are elsewhere on the internet, host the folder
  online or use a tunnel, then start with `PUBLIC_URL=https://your-address node server.js`.
- This computer only: `HOST=127.0.0.1 node server.js`
- Empty rooms are removed after 10 minutes.

Rooms are kept in memory and disappear when the server stops.

## Moderation, names, sound
- The host of a private room sees Kick and Ban beside each player (click twice to confirm).
- A ban is tied to a random ID kept in the player's browser, and lasts while the room exists.
  Clearing site data or using a private window gets around it.
- Tabs of one browser share that ID. To test banning, join from a private window or another browser.
- Names must be unique within a room (capital letters are ignored).
- The speaker button mutes sound. Audio starts after your first click.
