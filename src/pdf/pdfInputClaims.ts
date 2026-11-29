/**
 * HAM-414：正文输入认领表。
 *
 * 矩形框选、绘图、选区手柄、宿主/侧栏拖拽在开始交互时登记一个可取消
 * 的认领；双指手势接管时统一取消未提交的草稿并释放其捕获，保证不会出现
 * 「第一指在画框、第二指在缩放」的并行写入。
 */

type Claim = {
  /** 交互所在元素：用来判断认领属于哪个阅读器实例。 */
  scope: Element
  owner?: Element
  cancel: () => void
  /**
   * true：进行中的显式拖拽（手柄、宿主/侧栏拖动），双指不得抢占；
   * false：尚未提交的草稿（矩形框选），双指接管时取消。
   */
  blocking: boolean
}

const claims = new Set<Claim>()

/** 登记一次进行中的输入，返回撤销登记的清理函数。 */
export function claimPdfInput(
  scope: Element | null,
  cancel: () => void,
  options?: { blocking?: boolean; owner?: Element }
): () => void {
  if (!scope) return () => undefined
  const claim: Claim = {
    scope,
    cancel,
    owner: options?.owner,
    blocking: options?.blocking === true
  }
  claims.add(claim)
  return () => {
    claims.delete(claim)
  }
}

function related(claim: Claim, root: Element) {
  if (claim.owner) return claim.owner === root
  const reader = claim.scope.closest('.hamster-reader')
  if (reader) return reader === root
  if (root.contains(claim.scope)) return true
  // A wrapper may own its only reader. A shared host must name the column
  // for this drag at registration time.
  return (
    claim.scope.contains(root) &&
    claim.scope.querySelectorAll('.hamster-reader').length <= 1
  )
}

/** 是否有进行中的显式拖拽认领（双指不得抢占）。 */
export function hasBlockingPdfInputClaim(root: Element): boolean {
  for (const claim of Array.from(claims)) {
    if (!claim.scope.isConnected) claims.delete(claim)
    else if (claim.blocking && related(claim, root)) return true
  }
  return markedClaims(root, '[data-pdf-input-claim="block"]').length > 0
}

function markedClaims(root: Element, selector: string) {
  return Array.from(root.querySelectorAll(selector)).filter(
    (element) =>
      !root.matches('.hamster-reader') ||
      element.closest('.hamster-reader') === root
  )
}

/**
 * 取消 `root` 阅读器范围内（含包裹容器的祖先认领）的待定草稿认领。
 * 进行中的显式拖拽不会被取消。返回是否取消过任何认领。
 */
export function cancelPdfInputClaims(root: Element): boolean {
  let cancelled = false
  for (const claim of Array.from(claims)) {
    if (!claim.scope.isConnected) {
      claims.delete(claim)
      continue
    }
    if (claim.blocking || !related(claim, root)) continue
    claims.delete(claim)
    claim.cancel()
    cancelled = true
  }
  return cancelled
}

/** 供没有直接引用认领模块的宿主使用：带标记的元素同样会被取消。 */
export function cancelMarkedInputClaims(root: Element): boolean {
  const marked = markedClaims(
    root,
    '[data-pdf-input-claim]:not([data-pdf-input-claim="block"])'
  )
  for (const element of marked) {
    element.removeAttribute('data-pdf-input-claim')
    element.dispatchEvent(
      new CustomEvent('pdf-input-cancel', { bubbles: true, composed: true })
    )
  }
  return marked.length > 0
}
