import { Navigate, useLocation, useParams } from "react-router";
import NotFound from "./not-found";
import { SITE_PATHS, robotHref } from "@/site/routes";

/**
 * Old robot links from before #67 (`/<slug>` and `/<slug>/<tab>`, e.g. bookmarks):
 * redirect to `/robot/<slug>[/<tab>]`, keeping the query and hash. Site paths are
 * never treated as robots.
 */
export default function LegacyRobot() {
  const { slug = "", "*": rest = "" } = useParams();
  const { search, hash } = useLocation();
  if (SITE_PATHS.includes(slug)) return <NotFound />;
  return <Navigate to={robotHref(slug) + (rest ? "/" + rest : "") + search + hash} replace />;
}
