
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getTrelloClientForUser } from "@/lib/trello";

export async function GET() {
    const { userId } = await auth();
    if (!userId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const trello = await getTrelloClientForUser(userId);

        if (!trello) {
            return NextResponse.json({ error: "Trello not connected" }, { status: 404 });
        }

        const boards = await trello.getBoards();
        return NextResponse.json(boards);

    } catch {
        return NextResponse.json({ error: "Trello boards unavailable" }, { status: 503 });
    }
}
