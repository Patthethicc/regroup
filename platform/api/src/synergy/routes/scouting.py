"""Scouting reports on opponents a group knows it will play."""

import uuid
from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from synergy import facts, jobs, riot
from synergy.db import get_db
from synergy.models import Group, Membership, Role, ScoutReport, now
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/scouting", tags=["scouting"])
MOST, KEPT = 10, timedelta(days=14)
STUCK = timedelta(minutes=30)  # the worker isn't running, or stopped halfway


class NewReport(BaseModel):
    riot_ids: Annotated[list[str], Field(min_length=1, max_length=5)]
    clash: bool = False  # find the rest of the Clash team of the first one
    # Scouting people from champion select is against Riot's rules, so this has to be said.
    arranged: Literal[True]

    @field_validator("riot_ids")
    @classmethod
    def real(cls, names: list[str]) -> list[str]:
        clean = ["#".join(riot.split(n)) for n in names]
        if len({n.lower() for n in clean}) < len(clean):
            raise ValueError("The same Riot ID is in there twice.")
        return clean


class Reports(BaseModel):
    patch: str
    most: int
    reports: list[ReportOut]


class ReportOut(BaseModel):
    id: uuid.UUID
    name: str
    state: str
    problem: str | None
    created_at: datetime
    expires_at: datetime
    can_delete: bool
    result: dict | None


def show(r: ScoutReport, member: Membership) -> ReportOut:
    stuck = r.state == "waiting" and r.created_at < now() - STUCK
    return ReportOut(
        id=r.id,
        name=(r.result or {}).get("team") or r.name,
        state="failed" if stuck else r.state,
        problem="This took too long. Delete it and try again." if stuck else r.problem,
        created_at=r.created_at,
        expires_at=r.expires_at,
        can_delete=r.author_id == member.user_id or member.role in (Role.COACH, Role.OWNER),
        result=r.result,
    )


@router.get("")
def list_reports(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> Reports:
    found = db.scalars(
        select(ScoutReport)
        .where(ScoutReport.group_id == member.group_id, ScoutReport.expires_at > now())
        .order_by(ScoutReport.created_at.desc())
    )
    reports = [show(r, member) for r in found]
    return Reports(patch=facts.patch(db), most=MOST, reports=reports)


@router.post("", status_code=201)
def ask_for_report(
    body: NewReport,
    member: Membership = Depends(group_member(Role.PLAYER)),
    db: Session = Depends(get_db),
) -> ReportOut:
    if body.clash and len(body.riot_ids) > 1:
        raise HTTPException(422, "For a Clash team, one Riot ID is enough.")
    db.execute(select(Group.id).where(Group.id == member.group_id).with_for_update())
    mine = select(func.count()).where(
        ScoutReport.group_id == member.group_id, ScoutReport.expires_at > now()
    )
    if db.scalar(mine) >= MOST:
        raise HTTPException(409, f"A group can keep {MOST} reports. Delete one first.")
    # Each takes minutes of Riot's allowance, which every group shares.
    recent = ScoutReport.created_at > now() - STUCK
    if db.scalar(mine.where(ScoutReport.state == "waiting", recent)):
        raise HTTPException(409, "Wait for the report that is being made.")
    more = f" and {len(body.riot_ids) - 1} more" if len(body.riot_ids) > 1 else ""
    report = ScoutReport(
        group_id=member.group_id,
        author_id=member.user_id,
        name=body.riot_ids[0] + more,
        asked=body.model_dump(include={"riot_ids", "clash"}),
        expires_at=now() + KEPT,
    )
    db.add(report)
    db.commit()
    jobs.ask("scout", f"scout:{report.id}", report_id=str(report.id))
    return show(report, member)


@router.delete("/{report_id}", status_code=204)
def delete_report(
    report_id: uuid.UUID,
    member: Membership = Depends(group_member(Role.PLAYER)),
    db: Session = Depends(get_db),
) -> None:
    report = db.get(ScoutReport, report_id)
    if not report or report.group_id != member.group_id:
        raise HTTPException(404, "Not found")
    if not show(report, member).can_delete:
        raise HTTPException(403, "Only whoever asked for it or a coach can delete it")
    db.delete(report)
    db.commit()
