// Prüft das GitHub-Repository regelmässig auf neue Versionen (SemVer).
// Nutzt zuerst GitHub Releases (/releases/latest) und fällt automatisch auf
// manifest.json im main-Branch zurück, falls noch kein Release existiert.
(() => {
  const UPDATE_REPO = 'Andrebuerkk/Grammatik-addon';
  const UPDATE_BRANCH = 'main';
  const UPDATE_ALARM = 'rs-update-check';
  const CHECK_INTERVAL_MINUTES = 720; // alle 12 Stunden

  function parseSemver(value) {
    const match = String(value || '').trim().replace(/^v/i, '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    if (!match) return null;
    return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)];
  }

  function compareSemver(a, b) {
    const left = parseSemver(a);
    const right = parseSemver(b);
    if (!left || !right) return 0;
    for (let index = 0; index < 3; index += 1) {
      if (left[index] !== right[index]) return left[index] - right[index];
    }
    return 0;
  }

  async function fetchLatestFromGitHub() {
    try {
      const releaseRes = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' }
      });
      if (releaseRes.ok) {
        const release = await releaseRes.json();
        const version = String(release.tag_name || '').replace(/^v/i, '');
        if (parseSemver(version)) {
          const zipAsset = Array.isArray(release.assets)
            ? release.assets.find((asset) => /\.zip$/i.test(asset.name || '')
              && /^https:\/\/github\.com\//.test(asset.browser_download_url || ''))
            : null;
          return {
            version,
            downloadUrl: zipAsset?.browser_download_url || `https://github.com/${UPDATE_REPO}/archive/refs/tags/${encodeURIComponent(release.tag_name)}.zip`,
            releaseUrl: release.html_url || `https://github.com/${UPDATE_REPO}/releases/latest`,
            source: 'release'
          };
        }
      }
    } catch {
      // Fallback auf raw.githubusercontent.com (kein 60/h API-Rate-Limit).
    }

    const manifestRes = await fetch(`https://raw.githubusercontent.com/${UPDATE_REPO}/${UPDATE_BRANCH}/manifest.json`, {
      cache: 'no-store'
    });
    if (!manifestRes.ok) {
      throw new Error(manifestRes.status === 404
        ? 'Repository nicht gefunden (404 – GitHub-Repo muss öffentlich sein).'
        : `GitHub-Abfrage fehlgeschlagen (${manifestRes.status})`);
    }
    const remoteManifest = await manifestRes.json();
    const version = String(remoteManifest.version || '');
    if (!parseSemver(version)) throw new Error('Ungültige Versionsnummer im Repository.');
    return {
      version,
      downloadUrl: `https://github.com/${UPDATE_REPO}/archive/refs/heads/${UPDATE_BRANCH}.zip`,
      releaseUrl: `https://github.com/${UPDATE_REPO}`,
      source: 'branch'
    };
  }

  async function checkForUpdates({ force = false } = {}) {
    const currentVersion = chrome.runtime.getManifest?.().version || '0.0.0';
    if (!force) {
      const { updateInfo } = await chrome.storage.local.get({ updateInfo: null });
      if (updateInfo?.checkedAt && Date.now() - updateInfo.checkedAt < CHECK_INTERVAL_MINUTES * 60 * 1000
        && updateInfo.currentVersion === currentVersion) {
        return updateInfo;
      }
    }

    const latest = await fetchLatestFromGitHub();
    const updateInfo = {
      currentVersion,
      latestVersion: latest.version,
      updateAvailable: compareSemver(latest.version, currentVersion) > 0,
      downloadUrl: latest.downloadUrl,
      releaseUrl: latest.releaseUrl,
      source: latest.source,
      checkedAt: Date.now()
    };
    await chrome.storage.local.set({ updateInfo });
    return updateInfo;
  }

  function scheduleUpdateChecks() {
    chrome.alarms?.create(UPDATE_ALARM, { periodInMinutes: CHECK_INTERVAL_MINUTES });
  }

  chrome.runtime.onInstalled?.addListener(() => {
    scheduleUpdateChecks();
    checkForUpdates().catch(() => {});
  });

  chrome.runtime.onStartup?.addListener(() => {
    scheduleUpdateChecks();
    checkForUpdates().catch(() => {});
  });

  chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === UPDATE_ALARM) checkForUpdates({ force: true }).catch(() => {});
  });

  chrome.runtime.onMessage?.addListener((message, sender, sendResponse) => {
    if (sender?.tab || message?.type !== 'RS_CHECK_UPDATES') return false;
    checkForUpdates({ force: Boolean(message.force) })
      .then((updateInfo) => sendResponse({ ok: true, updateInfo }))
      .catch((error) => sendResponse({ ok: false, error: error.message || 'Update-Prüfung fehlgeschlagen.' }));
    return true;
  });

  globalThis.RS = globalThis.RS || {};
  globalThis.RS.updater = { parseSemver, compareSemver, checkForUpdates, UPDATE_REPO };
})();
