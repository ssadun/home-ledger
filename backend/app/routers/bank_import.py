import uuid
from fastapi import APIRouter, Depends, UploadFile, File, Form, HTTPException
from sqlalchemy.orm import Session
from typing import Optional
from app.database import get_db
from app.models import User
from app.services.auth import get_current_user
from app.services.bank_import import (
    parse_bank_file, import_transactions, import_investments, import_pension,
)

router = APIRouter(prefix="/api/import", tags=["import"])


@router.post("/preview")
async def preview_import(
    file: UploadFile = File(...),
    bank: Optional[str] = Form(None),   # "garanti" | "on_burgan" | "auto"
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Dosyayı yükle, parse et, önizleme döndür.
    Kullanıcı gözden geçirip onayladıktan sonra /confirm çağrılır.
    """
    content = await file.read()
    filename = file.filename or ""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""

    if ext not in ("xls", "xlsx", "csv", "pdf"):
        raise HTTPException(400, "Desteklenen formatlar: XLS, XLSX, CSV, PDF")

    result = parse_bank_file(
        content=content,
        filename=filename,
        bank_hint=bank or "auto",
        db=db,
        owner_name=current_user.full_name or "",
    )
    return result


@router.post("/confirm")
async def confirm_import(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Önizlemeden onaylanan işlemleri veritabanına kaydet.
    payload: { rows: [...], bank: str, skip_duplicates: bool, source_filename: str }
    """
    rows = payload.get("rows", [])
    skip_duplicates = payload.get("skip_duplicates", True)

    if not rows:
        raise HTTPException(400, "İçe aktarılacak işlem yok")

    result = import_transactions(
        db=db,
        owner_id=current_user.id,
        rows=rows,
        skip_duplicates=skip_duplicates,
        source_filename=payload.get("source_filename"),
    )
    return result


@router.post("/confirm-investments")
async def confirm_investments(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Midas portföy önizlemesinden onaylanan varlıkları Investment tablosuna yazar.
    payload: { investments: [...], portfolio: {...}, upsert: bool }
    """
    holdings = payload.get("investments", [])
    if not holdings:
        raise HTTPException(400, "İçe aktarılacak yatırım yok")

    return import_investments(
        db=db,
        owner_id=current_user.id,
        holdings=holdings,
        upsert=payload.get("upsert", True),
        portfolio=payload.get("portfolio") or {},
        sync_holdings=True,
    )


@router.post("/confirm-pension")
async def confirm_pension(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    BES birikim özeti önizlemesinden onaylanan sözleşmeyi kaydeder: "pension" tipli
    Account (sözleşme no ile upsert) + fon başına Investment.
    payload: { pension: {...}, funds: [...] }
    """
    pension = payload.get("pension") or {}
    funds = payload.get("funds") or []
    if not pension.get("contract_no"):
        raise HTTPException(400, "Sözleşme numarası olmadan emeklilik hesabı kaydedilemez")

    return import_pension(
        db=db,
        owner_id=current_user.id,
        pension=pension,
        funds=funds,
    )


VIRMAN_DIFF_NOTE = "virman_fark"


@router.post("/virman-diff")
def rebuild_virman_diff(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Overnight (gecelik faizli) hesap için her güne tek bir sanal kayıt üretir:
    günlük giriş virmanı eksi bir önceki virman gününün giriş virmanı (= günün faizi).
    İdempotent: hesabın eski sanal kayıtları silinip baştan hesaplanır. payload: {account_key}"""
    from collections import defaultdict
    from app.models import Transaction, TransactionType, Account

    key = payload.get("account_key")
    acc = db.query(Account).filter(Account.account_key == key).first()
    if not acc or acc.bank_subtype != "overnight":
        raise HTTPException(400, "Hesap gecelik faizli (overnight) bir hesap değil")

    q = db.query(Transaction).filter(Transaction.owner_id == current_user.id, Transaction.payment_method == key)
    q.filter(Transaction.note == VIRMAN_DIFF_NOTE).delete(synchronize_session=False)

    # Günlük "ON Hesap Virman" girişi (anapara + birikmiş faiz) -- ardışık günlerin farkı o günün faizidir.
    sweep = defaultdict(float)
    for t in q.filter(Transaction.category_key == "wire-transfer", Transaction.type == TransactionType.income).all():
        if "virman" in (t.description or "").replace("İ", "i").replace("I", "ı").lower().replace("ı", "i"):
            sweep[t.date] += t.amount_try if t.amount_try is not None else t.amount

    created = 0
    days = sorted(sweep)
    for prev, d in zip(days, days[1:]):
        # Hafta sonu faizi, virman gelen ilk güne (Pazartesi) toplu yazılır; hafta sonuna kayıt açılmaz.
        diff = round(sweep[d] - sweep[prev], 2)
        db.add(Transaction(
            owner_id=current_user.id, type=TransactionType.income if diff >= 0 else TransactionType.expense,
            amount=abs(diff), currency="TRY", amount_try=abs(diff), date=d,
            description="Net virman farkı (önceki güne göre)", note=VIRMAN_DIFF_NOTE,
            category_key="wire-transfer", payment_method=key, payer="Sadun", paying_for="–",
        ))
        created += 1
    db.commit()
    return {"created": created}
