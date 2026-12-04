/** Read bounded UTF-8 lines from a response, including across transport chunks. */
export async function* streamLines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let ended = false;
  const maxLine = 2_000_000;
  try {
    while (true) {
      const { done, value } = await reader.read();
      ended = done;
      pending += decoder.decode(value, { stream: !done });
      let start = 0;
      for (
        let end = pending.indexOf("\n");
        end !== -1;
        end = pending.indexOf("\n", start)
      ) {
        if (end - start > maxLine) throw new Error("Stream line is too long.");
        yield pending.slice(start, end).replace(/\r$/u, "");
        start = end + 1;
      }
      pending = pending.slice(start);
      if (pending.length > maxLine) throw new Error("Stream line is too long.");
      if (done) {
        if (pending) yield pending.replace(/\r$/u, "");
        break;
      }
    }
  } finally {
    if (!ended) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
