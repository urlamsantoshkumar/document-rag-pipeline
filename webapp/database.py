"""Durable workspace records, compatible with SQLite and PostgreSQL."""
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Column, ForeignKey, Integer, LargeBinary, String, Text, create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker

Base = declarative_base()


def uid():
    return str(uuid4())


def now():
    return datetime.now(timezone.utc).isoformat()


class Document(Base):
    __tablename__ = "documents"
    id = Column(String(36), primary_key=True, default=uid)
    name = Column(String(240), nullable=False)
    digest = Column(String(64), nullable=False, unique=True)
    suffix = Column(String(10), nullable=False)
    size = Column(Integer, nullable=False)
    status = Column(String(20), default="queued", nullable=False)
    progress = Column(Integer, default=0)
    words = Column(Integer, default=0)
    chunks = Column(Integer, default=0)
    embedding_key = Column(String(240), default="")
    error = Column(Text, default="")
    created_at = Column(String(40), default=now)


class UploadContent(Base):
    """Original uploads for hosts with an ephemeral filesystem; never sent in API responses."""
    __tablename__ = "upload_contents"
    document_id = Column(String(36), ForeignKey("documents.id", ondelete="CASCADE"), primary_key=True)
    content = Column(LargeBinary, nullable=False)


class Chunk(Base):
    __tablename__ = "chunks"
    id = Column(Integer, primary_key=True, autoincrement=True)
    document_id = Column(String(36), ForeignKey("documents.id", ondelete="CASCADE"), index=True)
    position = Column(Integer, nullable=False)
    text = Column(Text, nullable=False)
    vector = Column(JSON, nullable=False)


class Conversation(Base):
    __tablename__ = "conversations"
    id = Column(String(36), primary_key=True, default=uid)
    title = Column(String(100), default="New conversation")
    document_ids = Column(JSON, default=list)
    created_at = Column(String(40), default=now)
    updated_at = Column(String(40), default=now)


class Message(Base):
    __tablename__ = "messages"
    id = Column(Integer, primary_key=True, autoincrement=True)
    conversation_id = Column(String(36), ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    role = Column(String(20), nullable=False)
    content = Column(Text, nullable=False)
    sources = Column(JSON, default=list)
    created_at = Column(String(40), default=now)


def connect_database(url):
    # Neon supplies a standard PostgreSQL URL; this project uses psycopg 3.
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    engine = create_engine(url, connect_args={"check_same_thread": False, "timeout": 30} if url.startswith("sqlite") else {}, pool_pre_ping=True)
    if url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def configure_sqlite(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA journal_mode=WAL")
    Base.metadata.create_all(engine)
    return engine, sessionmaker(engine, expire_on_commit=False)
