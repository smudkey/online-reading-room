"""SMTP transport shared by registration and password recovery."""
from dataclasses import dataclass, field
import os
import smtplib
import ssl


@dataclass(frozen=True)
class MailSettings:
    host: str
    port: int
    sender: str
    username: str
    password: str = field(repr=False)
    implicit_tls: bool
    starttls: bool

    @property
    def verified_registration(self):
        return bool(self.username and self.password and (self.implicit_tls or self.starttls))


def settings():
    host, sender = os.getenv('SMTP_HOST', '').strip(), os.getenv('SMTP_FROM', '').strip()
    implicit_tls = os.getenv('SMTP_SSL', '0') == '1'
    try:
        port = int(os.getenv('SMTP_PORT', '465' if implicit_tls else '587'))
    except ValueError:
        return None
    if not host or not sender or not 1 <= port <= 65535:
        return None
    return MailSettings(host, port, sender, os.getenv('SMTP_USERNAME', '').strip(), os.getenv('SMTP_PASSWORD', ''),
                        implicit_tls, not implicit_tls and os.getenv('SMTP_STARTTLS', '1') == '1')


def send_message(config, message):
    context = ssl.create_default_context() if config.implicit_tls or config.starttls else None
    connection = (smtplib.SMTP_SSL(config.host, config.port, timeout=10, context=context)
                  if config.implicit_tls else smtplib.SMTP(config.host, config.port, timeout=10))
    with connection as smtp:
        if config.starttls:
            smtp.starttls(context=context)
        if config.username:
            smtp.login(config.username, config.password)
        smtp.send_message(message)
