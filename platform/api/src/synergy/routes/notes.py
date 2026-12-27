"""Notes on a game, written by coaches and read by the whole group."""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from synergy.db import get_db
from synergy.models import GroupMatch, Membership, Note, Role
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/games/{match_id}/notes", tags=["notes"])
LIMIT = 50


class NewNote(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    minute: Annotated[int, Field(ge=0, le=200)] | None = None


class NoteOut(BaseModel):
    id: uuid.UUID
    text: str
    minute: int | None
    author: str | None  # empty once that person is gone
    created_at: datetime
    can_delete: bool


def show(note: Note, member: Membership) -> NoteOut:
    return NoteOut(
        id=note.id,
        text=note.text,
        minute=note.minute,
        author=note.author.name if note.author else None,
        created_at=note.created_at,
        can_delete=member.role == Role.OWNER or note.author_id == member.user_id,
    )


@router.get("")
def list_notes(
    match_id: str, member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> list[NoteOut]:
    notes = db.scalars(
        select(Note)
        .where(Note.group_id == member.group_id, Note.match_id == match_id)
        .options(joinedload(Note.author))
        .order_by(Note.minute.nulls_first(), Note.created_at)
    )
    return [show(n, member) for n in notes]


@router.post("", status_code=201)
def add_note(
    match_id: str,
    body: NewNote,
    member: Membership = Depends(group_member(Role.COACH)),
    db: Session = Depends(get_db),
) -> NoteOut:
    game = select(GroupMatch).where(
        GroupMatch.group_id == member.group_id,
        GroupMatch.match_id == match_id,
        GroupMatch.blue.is_not(None),
    )
    if not db.scalar(game.with_for_update()):
        raise HTTPException(404, "Game not found")
    mine = select(func.count()).where(Note.group_id == member.group_id, Note.match_id == match_id)
    if db.scalar(mine) >= LIMIT:
        raise HTTPException(409, f"A game holds {LIMIT} notes. Remove one first.")
    note = Note(
        group_id=member.group_id,
        match_id=match_id,
        author_id=member.user_id,
        minute=body.minute,
        text=body.text,
    )
    db.add(note)
    db.commit()
    return show(note, member)


@router.delete("/{note_id}", status_code=204)
def remove_note(
    match_id: str,
    note_id: uuid.UUID,
    member: Membership = Depends(group_member()),
    db: Session = Depends(get_db),
) -> None:
    """For whoever wrote it, and the group's owner."""
    note = db.scalar(
        select(Note).where(
            Note.id == note_id, Note.group_id == member.group_id, Note.match_id == match_id
        )
    )
    if not note:
        raise HTTPException(404, "Note not found")
    if not show(note, member).can_delete:
        raise HTTPException(403, "Only its writer or the group's owner can remove a note")
    db.delete(note)
    db.commit()
