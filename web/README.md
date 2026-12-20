# gifttrack.app

The static site behind GiftList's invite links (`https://gifttrack.app/list/<CODE>`,
see `src/services/InviteLinks.ts`). Hosted on Cloudflare Pages (project
`gifttrack`) from this folder, with no build step. The **Deploy web app**
workflow deploys it, after the web version at app.gifttrack.app; this
README isn't uploaded.

- `.well-known/assetlinks.json`: tells Android that GiftList may open these
  links. It lists the SHA-256 fingerprints from Play Console › App integrity
  › App signing › "Copy all certificate fingerprints" › SHA-256. If a key is
  added or changed there (or a build signed with another key needs links),
  add its fingerprint here, upper case with colons.
- `invite.html`: what a browser shows for an invite link (no app, or not
  Android): the code, a button to open it in the web version
  (`app.gifttrack.app/list/<CODE>`) and, on Android, how to install. `_redirects` sends `/list/*` and
  `/join/*` there.
- `index.html`: the home page, linking to the web version and the Android app.

Check verification with Google's tool:
https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://gifttrack.app&relation=delegate_permission/common.handle_all_urls
