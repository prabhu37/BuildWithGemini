"""Real-Time Event Bus (SSE) for Synchronizing Patient & Admin Portals.

Publishes authoritative post-commit events (slot_booked, queue_updated,
whatsapp_updated, slots_reset, roster_updated, patient_verified) from both
synchronous FastAPI handlers/tools and async coroutines to all connected
Server-Sent Events (SSE) clients.
"""

from __future__ import annotations

import asyncio
import json
import threading
from datetime import datetime
from typing import Any, AsyncGenerator, Dict, Optional, Set


class RealtimeEventBus:
    """Thread-safe & asyncio-safe pub/sub broadcaster for SSE streams."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._subscribers: Set[asyncio.Queue[str]] = set()
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        with self._lock:
            self._loop = loop

    def subscribe(self) -> asyncio.Queue[str]:
        loop = asyncio.get_running_loop()
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=100)
        with self._lock:
            self._loop = loop
            self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[str]) -> None:
        with self._lock:
            self._subscribers.discard(q)

    def publish(self, event_type: str, data: Optional[Dict[str, Any]] = None) -> None:
        """Broadcast a post-commit event to all active SSE subscribers."""
        payload = {
            "type": event_type,
            "timestamp": datetime.now().isoformat(timespec="seconds"),
            "data": data or {},
        }
        frame = f"event: {event_type}\ndata: {json.dumps(payload)}\n\n"

        with self._lock:
            subs = list(self._subscribers)
            loop = self._loop

        if not subs or loop is None or loop.is_closed():
            return

        def _enqueue() -> None:
            for q in subs:
                try:
                    q.put_nowait(frame)
                except asyncio.QueueFull:
                    try:
                        q.get_nowait()
                        q.put_nowait(frame)
                    except Exception:
                        pass

        try:
            running = asyncio.get_running_loop()
            if running is loop:
                _enqueue()
            else:
                loop.call_soon_threadsafe(_enqueue)
        except RuntimeError:
            loop.call_soon_threadsafe(_enqueue)

    async def stream(self) -> AsyncGenerator[str, None]:
        """Yield SSE frames with periodic keepalive pings."""
        q = self.subscribe()
        try:
            init_payload = json.dumps(
                {
                    "type": "connected",
                    "timestamp": datetime.now().isoformat(timespec="seconds"),
                }
            )
            yield f"event: connected\ndata: {init_payload}\n\n"
            while True:
                try:
                    frame = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield frame
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            self.unsubscribe(q)


event_bus = RealtimeEventBus()
