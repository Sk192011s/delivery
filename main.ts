// main.ts (Telegram Bot Proxy Server)
import { serve } from "https://deno.land/std@0.184.0/http/server.ts";

// --- Configuration (Get from Environment Variables) ---
const BOT_TOKEN = Deno.env.get("BOT_TOKEN");
const ADMIN_KEY = Deno.env.get("ADMIN_KEY"); // Your "Master Password"
const kv = await Deno.openKv();

// --- 1. Stream Handler (For APK) ---
async function streamVideoHandler(req: Request, id: string): Promise<Response> {
  if (!BOT_TOKEN) {
    return new Response("Server Error: BOT_TOKEN not set", { status: 500 });
  }

  // 1. Find File_ID from Deno KV using the movie 'id'
  const record = await kv.get(["movies", id]);
  if (!record.value) {
    return new Response("Movie not found", { status: 404 });
  }
  const fileId = record.value as string;

  try {
    // 2. Ask Telegram API for the file's download path
    const fileInfoRes = await fetch(
      `https://api.telegram.org/bot${BOT_TOKEN}/getFile?file_id=${fileId}`
    );
    const fileInfo = await fileInfoRes.json();
    if (!fileInfo.ok) {
      return new Response(`Telegram API Error: ${fileInfo.description}`, { status: 500 });
    }
    const filePath = fileInfo.result.file_path;
    const fileUrl = `https://api.telegram.org/file/bot${BOT_TOKEN}/${filePath}`;

    // 3. Proxy the Telegram file (Support Range requests for APK)
    const range = req.headers.get("Range");
    const headers = new Headers();
    if (range) {
      headers.set("Range", range);
    }
    
    console.log(`Streaming file: ${filePath} (Range: ${range || 'none'})`);
    
    const streamResponse = await fetch(fileUrl, { headers });
    
    // Pass back Telegram's response headers (like 206 Partial Content)
    const responseHeaders = new Headers(streamResponse.headers);
    responseHeaders.set("Accept-Ranges", "bytes"); // Ensure player knows we support seeking
    
    return new Response(streamResponse.body, {
      status: streamResponse.status,
      headers: responseHeaders,
    });

  } catch (e) {
    return new Response(e.message, { status: 500 });
  }
}

// --- 2. Admin Panel (To add movies) ---
async function adminPanelHandler(req: Request, key: string): Promise<Response> {
  if (key !== ADMIN_KEY) {
    return new Response("Invalid Admin Key", { status: 403 });
  }

  const method = req.method;

  // Handle adding a new movie
  if (method === "POST") {
    const formData = await req.formData();
    const movieId = (formData.get("movie_id") as string)?.trim();
    const fileId = (formData.get("file_id") as string)?.trim();

    if (movieId && fileId) {
      await kv.set(["movies", movieId], fileId);
      console.log(`Added movie: ${movieId} -> ${fileId}`);
    }
    // Redirect back to admin page
    return Response.redirect(req.url, 303);
  }
  
  // Show the Admin HTML Page
  let listHtml = "";
  const movies = kv.list({ prefix: ["movies"] });
  for await (const entry of movies) {
    listHtml += `<li>${entry.key[1]}: <code>${entry.value}</code></li>`;
  }

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Admin Panel</title>
        <style>
          body { font-family: system-ui, sans-serif; background: #121212; color: #e0e0e0; padding: 20px; }
          .container { max-width: 600px; margin: auto; background: #1e1e1e; padding: 25px; border-radius: 12px; }
          form { display: flex; flex-direction: column; gap: 15px; }
          input { padding: 12px; border-radius: 8px; border: 1px solid #333; background: #2a2a2a; color: #e0e0e0; }
          button { padding: 12px; background: #0d6efd; color: white; border: none; border-radius: 8px; cursor: pointer; }
          ul { background: #2a2a2a; padding: 15px; border-radius: 8px; }
          code { color: #7fdd7f; }
        </style>
    </head>
    <body>
        <div class="container">
            <h2>Add New Movie</h2>
            <form method="POST">
                <label>Movie ID (for APK link, e.g., 'dass-808'):</label>
                <input type="text" name="movie_id" placeholder="dass-808" required>
                
                <label>Telegram File_ID:</label>
                <input type="text" name="file_id" placeholder="AgACAg..." required>
                
                <button type="submit">Add Movie</button>
            </form>
            <hr>
            <h2>Current Movies</h2>
            <ul>${listHtml || "No movies added yet."}</ul>
        </div>
    </body>
    </html>
  `;
  return new Response(html, { headers: { "Content-Type": "text/html" } });
}

// --- 3. Main Server Router ---
serve(async (req) => {
  if (!BOT_TOKEN || !ADMIN_KEY) {
    return new Response("Server Error: Env variables not set", { status: 500 });
  }

  const url = new URL(req.url);

  // Route 1: /stream/:id (For APK)
  const streamMatch = new URLPattern({ pathname: "/stream/:id" }).exec(url);
  if (streamMatch) {
    const id = streamMatch.pathname.groups.id;
    return await streamVideoHandler(req, id);
  }

  // Route 2: /admin (For You)
  if (url.pathname === "/admin") {
    const key = url.searchParams.get("key");
    if (!key) return new Response("Admin key required", { status: 401 });
    return await adminPanelHandler(req, key);
  }

  // Route 3: Homepage
  return new Response("Telegram Bot Proxy Server is running.");
});
