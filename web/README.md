# gifttrack.app

The static site behind GiftList's invite links (`https://gifttrack.app/list/<CODE>`,
see `src/services/InviteLinks.ts`). Hosted on Cloudflare Pages from this folder;
no build step.

- `.well-known/assetlinks.json`: tells Android that GiftList may open these
  links. Replace the two placeholders with the app's SHA-256 signing
  fingerprints (Play Console › App integrity › App signing, and
  `eas credentials -p android` for the upload key), all upper case with colons.
- `invite.html`: what a browser shows for an invite link (no app, or not
  Android): the code and how to install. `_redirects` sends `/list/*` and
  `/join/*` there.
- `index.html`: the home page.

Check verification with Google's tool:
https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://gifttrack.app&relation=delegate_permission/common.handle_all_urls
