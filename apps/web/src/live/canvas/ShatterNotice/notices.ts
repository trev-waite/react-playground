const SUPPORT_TITLE = "Shatter needs Chrome on Mac";

type Notice = { title: string; body: string; time: string; emphasis?: string };

const notices: readonly Notice[] = [
  { title: "Draft saved", body: "Your changes to Chapter 3 are safe.", emphasis: "Chapter 3", time: "2m" },
  { title: "Invite sent to Mara", body: "Mara can now edit the storyboard.", time: "now" },
  { title: "Export ready", body: "Chapter 3 is ready as chapter-3.pdf.", time: "now" },
  { title: "Comment resolved", body: "The note on page 12 is closed.", time: "now" },
];

const supportNotice: Notice = {
  title: SUPPORT_TITLE,
  body: "This browser fades notices because it lacks HTML-in-Canvas.",
  time: "now",
};

export function noticeAt(index: number, supported: boolean | null) {
  const showSupport = index === 0 && supported === false;
  const notice = showSupport ? supportNotice : notices[Math.max(0, index - Number(supported === false)) % notices.length]!;
  return { ...notice, showSupport };
}
