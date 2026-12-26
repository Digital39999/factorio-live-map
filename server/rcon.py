"""Small asyncio client for Factorio's RCON."""
import asyncio, struct
class Rcon:
    def __init__(self, host, port, password):
        self.addr, self.password = (host, port), password
        self.lock, self.r, self.w, self.seq = asyncio.Lock(), None, None, 10
    async def _send(self, kind, text):
        self.seq += 1
        body = struct.pack('<ii', self.seq, kind) + text.encode() + b'\0\0'
        self.w.write(struct.pack('<i', len(body)) + body); await self.w.drain()
        return self.seq
    async def _recv(self):
        n, = struct.unpack('<i', await self.r.readexactly(4))
        b = await self.r.readexactly(n)
        return struct.unpack('<ii', b[:8]) + (b[8:-2],)
    async def _connect(self):
        self.r, self.w = await asyncio.open_connection(*self.addr)
        want = await self._send(3, self.password)
        while True:
            i, kind, _ = await self._recv()
            if kind == 2:
                if i != want: raise PermissionError('RCON password refused')
                return
    async def call(self, cmd, timeout=20):
        async with self.lock:
            try:
                async with asyncio.timeout(timeout):
                    if not self.w: await self._connect()
                    a = await self._send(2, '/' + cmd)
                    end = await self._send(2, '/lm_end')   # its answer proves the first one is complete
                    out, tries = [], 0
                    while True:
                        i, _, b = await self._recv()
                        if i == end:
                            if out or tries == 50: return b''.join(out).decode().strip()
                            # Factorio answers questions longer than about 70 characters one step late, after the marker. So ask for another marker
                            tries += 1; await asyncio.sleep(.02); end = await self._send(2, '/lm_end'); continue
                        if i == a: out.append(b)
            except BaseException:
                if self.w: self.w.close()
                self.w = None
                raise
