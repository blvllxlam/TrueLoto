import os

from aiogram.types import (InlineKeyboardButton, InlineKeyboardMarkup, KeyboardButton,
                           ReplyKeyboardMarkup, WebAppInfo)

from bot.texts import text_for


def main_keyboard(language_code: str | None, can_participate: bool = True) -> ReplyKeyboardMarkup:
    """Создаёт главное меню с кнопкой запуска Telegram Mini App."""
    texts = text_for(language_code)
    keyboard = [
        [KeyboardButton(text=texts["open_app"])],
        [KeyboardButton(text=texts["status"])],
        [KeyboardButton(text=texts["rules"])],
        [KeyboardButton(text=texts["language_selection"])],
        [KeyboardButton(text=texts["back"])],
    ]
    if can_participate:
        keyboard.insert(1, [KeyboardButton(text=texts["participate"])])

    return ReplyKeyboardMarkup(
        keyboard=keyboard,
        resize_keyboard=True,
    )


def participation_keyboard(language_code: str | None) -> ReplyKeyboardMarkup:
    """Создаёт тестовое меню участия в розыгрыше."""
    texts = text_for(language_code)
    return ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text=texts["join_draw"])],
            [KeyboardButton(text=texts["decline_prize"])],
            [KeyboardButton(text=texts["back"])],
        ],
        resize_keyboard=True,
    )


def mini_app_keyboard(language_code: str | None) -> InlineKeyboardMarkup:
    """Launch with signed Telegram initData via an inline Web App button."""
    url = os.getenv("MINI_APP_URL") or "https://snowy-union-1f23.b-lvl-lxl-am-a7b.workers.dev/"
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(
        text=text_for(language_code)["open_app"], web_app=WebAppInfo(url=url),
    )]])
