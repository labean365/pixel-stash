// Outbound links shown to the user. These only open a normal browser tab
// when clicked; the extension itself never contacts these addresses.

const FEEDBACK_PAGE = 'https://321enterprise.com/work/pixel-stash/';

/**
 * Feedback page on the website, tagged with the installed version and where
 * the click came from, e.g. /work/pixel-stash/?v=0.3.0&src=extension#feedback.
 * One stable page, so the destination (email now, a form later) can change
 * without a new build.
 */
export function feedbackUrl(src = 'extension') {
  const u = new URL(FEEDBACK_PAGE);
  u.searchParams.set('v', chrome.runtime.getManifest().version);
  u.searchParams.set('src', src);
  u.hash = 'feedback';
  return u.href;
}

export const SHORTCUTS_URL = 'chrome://extensions/shortcuts';

/** Where Chrome's download location is set (the base folder Pixel Stash saves into). */
export const DOWNLOAD_SETTINGS_URL = 'chrome://settings/downloads';
