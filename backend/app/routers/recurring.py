from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import text
from app.database import get_db
from app.models import RecurringExpense, User
from app.schemas import RecurringCreate, RecurringUpdate, RecurringOut
from app.services.auth import get_current_user
from app.services.recurring import refresh_next_due, roll_forward_due_dates

router = APIRouter(prefix="/api/recurring", tags=["recurring"])


def ensure_match_keyword_column(db: Session) -> None:
    """Add the optional calendar-matching override to an existing SQLite database."""
    if db.bind.dialect.name != "sqlite":
        return
    cols = {row[1] for row in db.execute(text("PRAGMA table_info(recurring_expenses)")).fetchall()}
    if "match_keyword" not in cols:
        db.execute(text("ALTER TABLE recurring_expenses ADD COLUMN match_keyword VARCHAR"))
    db.commit()


@router.get("/", response_model=List[RecurringOut])
def list_recurring(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    roll_forward_due_dates(db, owner_id=current_user.id)
    q = db.query(RecurringExpense).filter(RecurringExpense.owner_id == current_user.id)
    return q.order_by(RecurringExpense.id).all()


def _kw_match(desc: str, kw: str) -> bool:
    """SQL-LIKE style match on folded text: case/Turkish-insensitive substring; `%` or `*` = any run of characters."""
    import re
    if "%" not in kw and "*" not in kw:
        return kw in desc
    return re.search(".*".join(re.escape(p) for p in re.split(r"[%*]+", kw)), desc) is not None


@router.get("/links")
def recurring_links(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Real transactions that belong to each recurring item -> {rec_id: [tx, ...]} (newest first).

    A transaction goes to at most ONE item: the one whose matching text is longest (Match Keyword, or the item's
    first name word within the same category), then keyword > name+payment method > name; else same category and
    payment method with the amount within 5%. Ties go to the lower id. Card settlements never link; a transfer links only through the item's own Match Keyword."""
    from app.models import Transaction
    from app.services.bank_import import _fold

    recs = db.query(RecurringExpense).filter(RecurringExpense.owner_id == current_user.id).order_by(RecurringExpense.id).all()
    cands = []
    for r in recs:
        word = _fold((r.name or "").split()[0]) if (r.name or "").split() else ""
        cands.append((r, _fold(r.match_keyword or "").strip(), word if len(word) >= 4 else ""))
    out = {r.id: [] for r in recs}
    # Money moved between my own accounts is not a payment: an outgoing transfer whose twin (same day, same amount)
    # arrived on another account carrying my own name / a virman wording is only the funding leg.
    own = _fold(current_user.full_name or "").strip()
    own_words = ("VIRMAN", "VADESIZDEN", "VADESIZE", "VADELI HESAP", "KAZANDIRAN GUNLUK", "MIDAS MENKUL")
    own_in = set()
    for t in db.query(Transaction).filter(Transaction.owner_id == current_user.id, Transaction.type == "income",
                                          Transaction.category_key == "wire-transfer").all():
        d = _fold(t.description or "")
        if (own and own in d) or any(w in d for w in own_words):
            own_in.add((t.date, round(t.amount_try if t.amount_try is not None else t.amount, 2), t.payment_method))
    txs = (db.query(Transaction)
           .filter(Transaction.owner_id == current_user.id, Transaction.type == "expense",
                   Transaction.category_key != "credit-card-payment")
           .order_by(Transaction.date.desc()).all())
    for t in txs:
        desc = _fold(t.description or "")
        tv = t.amount_try if t.amount_try is not None else t.amount
        if t.category_key == "wire-transfer" and any(k[0] == t.date and k[1] == round(tv, 2) and k[2] != t.payment_method for k in own_in):
            continue   # funding leg of a move between my own accounts
        best, best_rank = None, (0, 0)
        for r, kw, word in cands:
            same_pm = bool(r.payment_method) and r.payment_method == t.payment_method
            same_cat = bool(r.category_key) and r.category_key == t.category_key
            if kw and _kw_match(desc, kw):
                if r.amount and (r.currency or "TRY") == "TRY" and tv < 0.01 * r.amount:
                    continue                # a tiny fee line that merely shares the keyword (e.g. "...NAFAKASI BEDELI-KOM")
                rank = (len(kw), 3)        # the user's own keyword: no category restriction, transfers included
            elif word and word in desc and same_cat and t.category_key != "wire-transfer":
                rank = (len(word), 2 if same_pm else 1)   # brand word only counts within the item's own category
            elif same_pm and same_cat and r.amount and (r.currency or "TRY") == "TRY" and abs(tv - r.amount) <= 0.05 * r.amount:
                rank = (1, 1)
            else:
                continue
            if rank > best_rank:   # the most specific text wins ("YOUTUBE" beats a broad "GOOGLE" keyword), then the lower id
                best, best_rank = r, rank
        if best is not None:
            out[best.id].append({
                "id": t.id, "date": t.date.isoformat(), "description": t.description, "amount": t.amount,
                "currency": t.currency.value if hasattr(t.currency, "value") else t.currency,
                "type": t.type.value if hasattr(t.type, "value") else t.type, "category_key": t.category_key,
                "payment_method": t.payment_method,
            })
    return out


@router.post("/", response_model=RecurringOut, status_code=201)
def create_recurring(
    payload: RecurringCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rec = RecurringExpense(**payload.model_dump(), owner_id=current_user.id)
    rec.is_active = (payload.status == "active")
    refresh_next_due(rec, db)
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return rec


@router.patch("/{rec_id}", response_model=RecurringOut)
def update_recurring(
    rec_id: int,
    payload: RecurringUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rec = db.query(RecurringExpense).filter(
        RecurringExpense.id == rec_id, RecurringExpense.owner_id == current_user.id
    ).first()
    if not rec:
        raise HTTPException(404, "Tekrarlayan kayıt bulunamadı")
    data = payload.model_dump(exclude_none=True)
    scheduling_fields = {
        "status", "frequency", "day_of_month", "weekend_rule",
        "start_date", "end_date", "next_due",
    }
    for field, value in data.items():
        setattr(rec, field, value)
    if "status" in data:
        rec.is_active = (data["status"] == "active")
    if scheduling_fields.intersection(data):
        refresh_next_due(rec, db)
    db.commit()
    db.refresh(rec)
    return rec


@router.delete("/{rec_id}", status_code=204)
def delete_recurring(rec_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    rec = db.query(RecurringExpense).filter(
        RecurringExpense.id == rec_id, RecurringExpense.owner_id == current_user.id
    ).first()
    if not rec:
        raise HTTPException(404, "Tekrarlayan kayıt bulunamadı")
    db.delete(rec)
    db.commit()
