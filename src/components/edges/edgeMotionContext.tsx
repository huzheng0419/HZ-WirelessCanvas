import { createContext, useContext } from 'react';

/**
 * 主题流光"预算"上下文。
 * 由画布层订阅一次 xyflow store 计算出"当前激活(选中相关)的边数",
 * 再下发一个布尔值:激活边数是否在装饰动画预算(<=DECORATIVE_EDGE_MOTION_LIMIT)内。
 * 这样每条边组件不再各自订阅 store 做 O(N) 遍历,避免 N 条边 × O(N) 的 O(N²) 重算。
 */
const EdgeMotionBudgetContext = createContext<boolean>(true);

export const EdgeMotionBudgetProvider = EdgeMotionBudgetContext.Provider;

export function useEdgeMotionBudget(): boolean {
  return useContext(EdgeMotionBudgetContext);
}
