export interface RepositoryLink {
  projectId:string; resourceId:string; name:string; url:string; branch?:string;
  head?:string; headBranch?:string; sha?:string; version?:string;
}

export function repositoryUrl(raw:string) {
  try {
    const url = new URL(raw.replace(/^git@([^:]+):/,"https://$1/").replace(/^ssh:\/\/(?:git@)?/,"https://"));
    if (!["https:","http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return "";
    return url.href.replace(/\.git\/?$/,"");
  } catch {return ""}
}
