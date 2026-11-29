import { useEffect, useState } from 'react'

const MOBILE_MEDIA_QUERY = '(max-width: 1023px)'

/**
 * Watches the Tailwind `lg` breakpoint (`< 1024px`) via `window.matchMedia`.
 * Returns `true` on phones and vertical tablets (`<= 1023px`), and `false` on
 * desktop workstations (`>= 1024px`).
 */
export default function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false
    }
    return window.matchMedia(MOBILE_MEDIA_QUERY).matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined
    }
    const mql = window.matchMedia(MOBILE_MEDIA_QUERY)
    const handleChange = (e) => {
      setIsMobile(e.matches)
    }

    setIsMobile(mql.matches)

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange)
      return () => mql.removeEventListener('change', handleChange)
    }
    mql.addListener(handleChange)
    return () => mql.removeListener(handleChange)
  }, [])

  return isMobile
}
