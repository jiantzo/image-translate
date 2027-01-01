# Image Translate (Firefox extension)

Translates text inside images and overlays the translation on the image. Google Cloud Vision reads the text and Claude translates it. Requires Firefox 128 or later.

You need your own API key for both services. Usage is billed to your accounts.

## 1. Get the API keys

### Google Cloud Vision

1. Create or select a project in the [Google Cloud console](https://console.cloud.google.com/).
2. Enable billing for the project. Vision requires it, even for usage within the free tier.
3. Enable the [Cloud Vision API](https://console.cloud.google.com/apis/library/vision.googleapis.com).
4. Go to **APIs & Services → Credentials → Create credentials → API key** and copy the key.
5. Recommended: edit the key and, under **API restrictions**, limit it to **Cloud Vision API**. Don't add a website restriction, since requests come from the extension rather than a website.

### Claude

1. Sign in to the [Claude Console](https://console.anthropic.com/) and make sure the account has API credit. A Claude chat subscription doesn't cover API usage.
2. Create a key under **API keys** and copy it. It's only shown once.

## 2. Install the extension

There is no build step.

### Temporary (until Firefox restarts)

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…** and select `manifest.json` in this folder.
   If the folder is inside WSL, open it from Windows as `\\wsl.localhost\<distro>\<path-to>\image-translate\manifest.json`.

### Permanent

Regular Firefox only keeps signed add-ons. Mozilla can sign it as an unlisted add-on, which isn't published in the add-on store:

1. Create signing credentials at <https://addons.mozilla.org/developers/addon/api/key/>. These are separate from the two API keys above.
2. If you don't own the add-on ID in `manifest.json` (`browser_specific_settings.gecko.id`), change it to your own. To sign an update, increase `version`.
3. From this folder, run:
   `npx web-ext sign --channel=unlisted --api-key=<JWT issuer> --api-secret=<JWT secret>`
4. Drag the `.xpi` it creates in `web-ext-artifacts/` into Firefox.

## 3. Add the keys

Right-click the toolbar icon and choose **Image Translate options**. Fill in the settings and click **Save**:

| Setting | Required | Notes |
| --- | --- | --- |
| Google Cloud Vision API key | Yes | |
| Claude API key | Yes | |
| Claude model | No | Any Claude API model ID. Defaults to `claude-haiku-5-5`. |
| Target language | No | Defaults to English. |
| Context hints | No | Names, terms and background for the translator, one per line, e.g. `東京 = Tokyo`. Only the first 4,000 characters are used. |

Keys are entered here only; there is no `.env` or config file. They are stored unencrypted in the extension's local storage in your Firefox profile.

Reload any tabs that were open before you installed the extension.

## Use

- **One image**: right-click it and choose **Translate Image**. Repeat to retry.
- **Every image on a site**: click the toolbar icon. The badge shows **ON**, and larger images are translated as they come into view. Click again to turn it off. The choice is remembered per site.

Auto-translate can make a lot of API calls on image-heavy sites, so consider setting a budget alert in Google Cloud and a spend limit in the Claude Console.

## Privacy

Images you translate are sent to Google Cloud Vision. The text found in them, along with your context hints, is sent to Anthropic. With auto-translate on, this happens for qualifying images on that site without a further prompt.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The options page opens when you try to translate | One or both API keys are missing. |
| `Vision API error 403` | Check that the Cloud Vision API and billing are enabled, and that the key's restrictions allow Vision. |
| `Claude API error 401` | The Claude key is wrong or was revoked. |
| `Claude API error 404` | The model ID is probably wrong. |
| `The image is too large to translate` | The limit is 7 MB per image. |
| `Image Translate was reloaded or updated` | Reload the page. |
