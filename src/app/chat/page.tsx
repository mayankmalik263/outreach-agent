import type { Metadata } from "next";
import Chat from "./chat";

export const metadata: Metadata = { title: "Chat · Outreach Agent" };

export default function ChatPage() {
  return <Chat />;
}
