import { Navigate, useParams } from "react-router";
import { DEFAULT_SUBPAGE, subpageHref } from "@/site/routes";

/** `/:slug` redirects to the default subpage. */
export default function RobotIndex() {
  const { slug = "" } = useParams();
  return <Navigate to={subpageHref(slug, DEFAULT_SUBPAGE)} replace />;
}
