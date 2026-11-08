import { useCallback, useRef, useState } from 'react'
import { useClickOutside } from '@/hooks/useClickOutside'

/** Own application menu visibility and its external dismissal routes.
 * @param initialOpenMenu - Menu visible for this mounted controller's initial render.
 * @returns Shared controlled-menu bindings and a stable canvas dismissal callback.
 */
export function useMenuController(initialOpenMenu: string | null = null) {
  const [openMenu, setOpenMenu] = useState<string | null>(initialOpenMenu)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const handleMenuAction = useCallback((action: () => void) => {
    action()
    setOpenMenu(null)
  }, [])
  const closeMenus = useCallback(() => {
    setOpenMenu(null)
  }, [])

  useClickOutside(menuRef, () => setOpenMenu(null))

  return { openMenu, setOpenMenu, menuRef, handleMenuAction, closeMenus }
}
