import { Navigate, useParams } from "react-router";
import { defaultSubpage, subpageHref } from "@/site/routes";

/** `/:slug` redirects to the default subpage (Control on a phone, Code otherwise). */
export default function RobotIndex() {
  const { slug = "" } = useParams();
  return <Navigate to={subpageHref(slug, defaultSubpage())} replace />;
}
