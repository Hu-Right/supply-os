/**
 * 产业带模块入口
 * Industry Belt Module Entry
 *
 * @module features/industry-belt
 * @description 导出名录页与带详情页（组件为内部私有，不导出）；API 调用按需直连。
 */
export { default as BeltMapDirectory } from "./pages/BeltMapDirectory";
export { default as BeltDetailPage } from "./pages/BeltDetailPage";
export type { BeltMapInitial } from "./pages/BeltMapDirectory";
export type { BeltDetailInitial } from "./pages/BeltDetailPage";
