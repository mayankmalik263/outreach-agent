import { redirect } from "next/navigation";

// The chat is part of the desk now. Old links and bookmarks still work.
export default function ChatPage() {
  redirect("/");
}
