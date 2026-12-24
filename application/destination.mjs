// The only implicit destination is one verified local folder binding.
export function folderTarget(folder, roots) {
  if (!folder) return null;
  const matches = [...roots].filter(([, root]) => folder === root || folder.startsWith(root + "/"));
  return matches.length === 1 ? matches[0][0] : null;
}
export function sameDestination(project, tasks) {
  return !!project && tasks.length > 0 && tasks.every(t => t.project === project && !t.create);
}
