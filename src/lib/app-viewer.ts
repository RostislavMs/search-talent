/**
 * The signed-in person as the header shows them. Type only, so client code can
 * import it without the server loader in lib/app-shell.
 */
export type AppViewer = {
  displayName: string | null;
  email: string | null;
  username: string | null;
  avatarUrl: string | null;
  isAdmin: boolean;
  /** In a company team: the profile menu then links to /my-space/companies. */
  hasCompanies: boolean;
  /** Applied to a vacancy at least once: the menu then links to /my-space/applications. */
  hasApplications: boolean;
  /**
   * The "Messages" icon: shown once the person has a conversation or is in a
   * company team (an empty inbox is not shown to everyone); `unread` for the
   * badge before the first poll.
   */
  messages: { show: boolean; unread: number };
} | null;
