export function scanLink(path, repository, visibility) {
  if (
    visibility !== "true" ||
    !repository ||
    !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[\w.-]{1,100}$/.test(repository) ||
    /\/\.{1,2}$/.test(repository)
  )
    return;
  const [, owner, name, tab, number] = path.split("/");
  if ((owner + "/" + name).toLowerCase() !== repository.toLowerCase()) return;
  const link = "https://stale-landing.vercel.app/scan/" + repository;
  return tab === "pull" && /^[1-9]\d{0,9}$/.test(number)
    ? link + "?pr=" + number
    : link;
}
