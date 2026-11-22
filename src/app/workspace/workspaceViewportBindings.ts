import { useCallback, type RefObject } from 'react'
import type { ReactFlowInstance, Viewport } from 'reactflow'
import type { GraphNode } from '@/common/types/graphNode'
import type { ProblemLocation } from '@/features/calculation/problemLocation'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { groupFrames } from '@/features/canvas/groupFrames'
import { inspectionViewport } from './inspectionViewport'

/** 在插入请求执行时读取画布中心，保持调用方持有的回调身份。
 * @param flowRef - 当前 renderer 实例的稳定 ref。
 * @returns 插入位置读取回调；挂载前沿用默认坐标。
 */
export function useViewportCenter(flowRef: RefObject<ReactFlowInstance | null>) {
  return useCallback((): { x: number; y: number } => {
    const instance = flowRef.current
    if (!instance) return { x: 300, y: 200 }
    const container = document.querySelector<HTMLElement>('.react-flow')
    if (!container) return { x: 300, y: 200 }
    const rect = container.getBoundingClientRect()
    return instance.screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    })
  }, [flowRef])
}

/** 按工作区实际可用区域连接显式定位，DOM 测量均在事件中执行。
 * @param options - Renderer 访问、本次渲染的节点与已有导航能力。
 * @param options.flowRef - 整组定位时读取当前实例及测量节点。
 * @param options.nodes - 问题和网络定位沿用本次渲染的节点。
 * @param options.locateMany - 已有工作区导航，统一管理返回视野记录。
 * @param options.closeNetworkInspection - 问题定位前关闭网络检查器。
 * @param options.locateProblemEvidence - 解析问题证据并更新高亮。
 * @returns 每次渲染新建的三个事件动作，保留原调用方的回调生命周期。
 */
export function useWorkspaceViewportBindings({
  flowRef,
  nodes,
  locateMany,
  closeNetworkInspection,
  locateProblemEvidence,
}: {
  flowRef: RefObject<ReactFlowInstance | null>
  nodes: GraphNode[]
  /**
   * Locate several canvas nodes and preserve the viewport to restore.
   * @param ids - Node identifiers.
   * @param viewport - Viewport to restore after inspection.
   */
  locateMany: (ids: string[], viewport?: Viewport) => void
  /** Close the active network inspection panel. */
  closeNetworkInspection: () => void
  /**
   * Resolve and locate the canvas elements identified by a problem.
   * @param evidence - Evidence from the selected diagnostic.
   * @returns Location result used to drive workspace feedback.
   */
  locateProblemEvidence: (evidence: Partial<ProblemLocation>) => ProblemLocation
}) {
  /**
   * Read rendered nodes for canvas measurement and positioning.
   * @returns Current React Flow nodes, or an empty list before mounting.
   */
  const getMeasuredNodes = useCallback(() => flowRef.current?.getNodes() ?? [], [flowRef])
  /**
   * Focus the canvas on nodes selected from the Objects browser.
   * @param ids - Identifiers of nodes represented by the chosen entries.
   */
  const locateBrowserMembers = (ids: string[]) => {
    const measured = getMeasuredNodes()
    const selectedIds = new Set(ids)
    const members = measured.filter(node => selectedIds.has(node.id))
    const canvas = document.querySelector('.react-flow')?.getBoundingClientRect()
    const complete =
      members.length === selectedIds.size &&
      members.every(
        node =>
          !node.hidden &&
          Number.isFinite(node.width) &&
          node.width! > 0 &&
          Number.isFinite(node.height) &&
          node.height! > 0,
      )
    const groups = useCanvasStore
      .getState()
      .groups.filter(
        group => group.nodeIds.length > 0 && group.nodeIds.every(id => selectedIds.has(id)),
      )
    const outlines = groupFrames(groups, measured)
    const viewport =
      canvas && complete && outlines.length === groups.length
        ? inspectionViewport(
            members,
            {
              x: 16,
              y: 100,
              width: canvas.width - 32,
              height: canvas.height - 240,
            },
            outlines,
          )
        : undefined
    locateMany(ids, viewport)
  }
  /**
   * Locate the canvas elements associated with selected problem evidence.
   * @param evidence - Evidence from the diagnostic entry.
   */
  const locateProblem = (evidence: Partial<ProblemLocation>) => {
    closeNetworkInspection()
    const location = locateProblemEvidence(evidence)
    const canvas = document.querySelector('.react-flow')?.getBoundingClientRect()
    const notices = document.querySelector('.canvas-notices')?.getBoundingClientRect()
    const viewport =
      canvas && notices
        ? inspectionViewport(
            nodes.filter(node => location.nodeIds.includes(node.id)),
            {
              x: notices.right - canvas.left + 16,
              y: 84,
              width: canvas.right - notices.right - 32,
              height: canvas.height - 220,
            },
          )
        : undefined
    locateMany(location.nodeIds, viewport)
  }
  /**
   * Locate network members and remember the viewport from before inspection.
   * @param ids - Identifiers of network members to frame.
   */
  const locateNetworkMembers = (ids: string[]) => {
    const canvas = document.querySelector('.react-flow')?.getBoundingClientRect()
    const panel = document.querySelector('[data-network-inspector]')?.getBoundingClientRect()
    const viewport =
      canvas && panel
        ? inspectionViewport(
            nodes.filter(node => ids.includes(node.id)),
            {
              x: 16,
              y: 84,
              width: panel.left - canvas.left - 32,
              height: canvas.height - 220,
            },
          )
        : undefined
    locateMany(ids, viewport)
  }
  return { locateBrowserMembers, locateProblem, locateNetworkMembers }
}
