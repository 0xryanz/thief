export function isPublicRoute(requestUrl: string): boolean {
  return (
    requestUrl.startsWith("/health") ||
    requestUrl.startsWith("/metrics") ||
    requestUrl.startsWith("/docs")
  );
}
