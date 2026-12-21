export function mayRecall(
  scope: boolean,
  sealed: boolean,
  compatible: boolean,
) {
  return scope && sealed && compatible;
}
export function sweep(pressure: boolean, rent: number, rebuild: number) {
  return pressure || rent >= rebuild;
}
