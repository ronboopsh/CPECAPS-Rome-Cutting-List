import React from 'react'
import { CheckCircle2, HelpCircle, Sun, Moon } from 'lucide-react'
import RomeLogo from './RomeLogo'
import StatusLed from './StatusLed'

export default function Header({
  theme = 'light',
  onToggleTheme,
  toastMessage,
  onNavClick,
  onOpenSplash,
  onOpenHelp,
}) {
  const isDark = theme === 'dark'

  const handleHomeClick = () => {
    if (typeof onOpenSplash === 'function') {
      onOpenSplash()
    } else if (typeof onNavClick === 'function') {
      onNavClick('Home')
    }
  }

  const handleHelpClick = () => {
    if (typeof onOpenHelp === 'function') {
      onOpenHelp()
    } else if (typeof onNavClick === 'function') {
      onNavClick('Help')
    }
  }

  return (
    <header className="w-full shadow-xs">
      {/* Single-Tier Matte-Black Navigation & Utility Bar */}
      <div className="bg-[#18181B] text-zinc-100 border-b border-zinc-800">
        <div className="max-w-[1680px] mx-auto px-2.5 sm:px-4 lg:px-6 h-12 flex items-center justify-between gap-1.5 sm:gap-2 text-[12px] sm:text-[13px]">
          {/* Left Side: Brand Button + Divider + Home & Help */}
          <nav className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={handleHomeClick}
              title="Return to Rome Cabinets Home"
              className="flex items-center gap-1.5 sm:gap-2 py-1 pr-0.5 sm:pr-1 rounded-md hover:opacity-90 transition-opacity focus:outline-none focus:ring-2 focus:ring-[#FACC15] cursor-pointer shrink-0 min-h-[36px]"
            >
              <RomeLogo variant="badge" className="w-5 h-5 shrink-0" />
              <span className="flex items-center gap-1 sm:gap-1.5 text-xs sm:text-sm font-extrabold tracking-tight uppercase text-white">
                <span>ROME</span>
                <span className="bg-[#FACC15] text-zinc-950 px-1 sm:px-1.5 py-0.5 rounded text-[9.5px] sm:text-[11px] font-black tracking-wide leading-none">
                  CABINETS
                </span>
              </span>
            </button>

            <span className="h-4 w-px bg-zinc-700 shrink-0" aria-hidden="true" />

            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
              <button
                type="button"
                onClick={handleHomeClick}
                className="px-2 sm:px-2.5 py-1.5 sm:py-1 min-h-[36px] sm:min-h-0 rounded text-zinc-200 hover:text-[#FACC15] hover:bg-zinc-800/80 font-medium transition-colors cursor-pointer"
              >
                Home
              </button>

              <button
                type="button"
                onClick={handleHelpClick}
                className="px-2 sm:px-2.5 py-1.5 sm:py-1 min-h-[36px] sm:min-h-0 rounded text-zinc-200 hover:text-[#FACC15] hover:bg-zinc-800/80 font-medium transition-colors flex items-center gap-1 sm:gap-1.5 cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
                <span>Help</span>
              </button>
            </div>
          </nav>

          {/* Right Side: System Status LED, Toast Pill, and Light / Dark Theme Toggle */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <StatusLed />
            {toastMessage && (
              <div className="hidden md:flex items-center gap-1.5 text-xs font-semibold text-zinc-950 bg-[#FACC15] px-3 py-0.5 rounded-full max-w-[320px] truncate">
                <CheckCircle2 className="w-3.5 h-3.5 text-zinc-950 shrink-0" />
                <span className="truncate">{toastMessage}</span>
              </div>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label="Toggle Light and Dark Mode"
              className="flex items-center bg-zinc-950 p-0.5 rounded-full border border-zinc-700 hover:border-[#FACC15] transition-all cursor-pointer min-h-[34px] sm:min-h-0"
            >
              <span
                className={`px-2 sm:px-2.5 py-1 sm:py-0.5 rounded-full text-xs flex items-center gap-1 transition-all ${
                  !isDark
                    ? 'bg-[#FACC15] text-zinc-950 font-bold shadow-xs'
                    : 'text-zinc-400 hover:text-zinc-100 font-medium'
                }`}
              >
                <Sun className="w-3.5 h-3.5 stroke-[2.3]" />
                <span className="hidden sm:inline">Light</span>
              </span>
              <span
                className={`px-2 sm:px-2.5 py-1 sm:py-0.5 rounded-full text-xs flex items-center gap-1 transition-all ${
                  isDark
                    ? 'bg-[#FACC15] text-zinc-950 font-bold shadow-xs'
                    : 'text-zinc-400 hover:text-zinc-100 font-medium'
                }`}
              >
                <Moon className="w-3.5 h-3.5 stroke-[2.3]" />
                <span className="hidden sm:inline">Dark</span>
              </span>
            </button>
          </div>
        </div>
      </div>
    </header>
  )
}
