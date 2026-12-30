import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function InstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Hide once already launched from the home screen
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Add ULTRON to Home Screen"
        title="Add to Home Screen"
        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#121217] border border-white/8 text-[#d4d4df] hover:text-white hover:border-[#ff2436]/40 transition-colors cursor-pointer shrink-0"
      >
        <Download className="w-4 h-4" />
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-5 bg-black/80"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#111116] border border-white/12 p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2
                id="install-guide-title"
                className="font-display text-lg font-semibold text-white"
              >
                Home Screen pe lagao
              </h2>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#9e9eae] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2.5 text-sm text-[#d4d4de] leading-relaxed">
                <li>
                  1. Safari mein neeche <Share className="inline w-4 h-4 mx-0.5 text-[#ff4554]" />{' '}
                  <strong>Share</strong> button tap karo.
                </li>
                <li>
                  2. Scroll karke <strong>Add to Home Screen</strong> select karo.
                </li>
                <li>
                  3. Top right pe <strong>Add</strong> dabao — ULTRON icon ready!
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-sm text-[#d4d4de] leading-relaxed">
                <li>
                  1. Chrome mein top right <strong>3 dots (⋮)</strong> menu kholo.
                </li>
                <li>
                  2. <strong>Add to Home screen</strong> ya <strong>Install app</strong> tap karo.
                </li>
                <li>
                  3. <strong>Add</strong> confirm karo — full-screen ULTRON app home screen pe aa
                  jaye gi.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[46px] rounded-xl bg-[#dc1428] text-sm font-medium text-white hover:bg-[#ff2436] transition-colors cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
