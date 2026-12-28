# Notes for Claude

- This repository is public. Do not put Claude session links (`Claude-Session:` lines or `claude.ai/code/...` URLs) in commit messages, pull requests or files.
- Browsers cache `app.js` and `style.css` separately from `index.html`. After changing either, run this before committing, or visitors get a broken mix of old and new files:

  ```sh
  for f in app.js style.css; do sed -i "s|\"$f[^\"]*\"|\"$f?v=$(sha256sum $f | cut -c1-8)\"|" index.html; done
  ```
