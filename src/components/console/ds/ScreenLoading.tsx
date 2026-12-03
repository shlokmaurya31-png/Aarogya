import { ScreenSkeleton } from "./index";

/**
 * Command centre §17.3: a screen's loading state (a skeleton shaped like a screen), used by the command centre's own
 * routes' loading.tsx. The Console 2/3 screens render whole, as before: their gates read the finished HTML.
 */
export default function ScreenLoading() { return <ScreenSkeleton />; }
