"""Serialize PDFium calls made by the web worker's request threads."""
from threading import RLock

PDFIUM_LOCK = RLock()
