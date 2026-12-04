import {Env} from "../types/env";
import {DbReservationEntry} from "../types/dbReservationEntry";
import {
    createWhatsAppMessage,
    getAllReservationsWithinNextFiveDays, getAllWhatsAppMessagesForPhone,
    markWhatsAppMessagesAsSent
} from "../handler/dbHandler";
import {sendCheckInMessageToGuestByWhatsApp, sendResponseToGuestByWhatsApp} from "../handler/whatsappHandler";
import {sendGeneralMessageToAdmin} from "./mailService";
import {askKnowledge} from "../usecases/askKnowledge";
import {ConversationHistoryEntry} from "../types/conversationHistoryEntry";
import {getAllKeypadCodes} from "../handler/nukiHandler";
import {NukiAuthEntry} from "../types/nukiAuthEntry";

export const SPECIAL_GUESTS = ["felix", "jonas", "mama", "ginkel", "block"];

function isSpecialGuest(guest: DbReservationEntry) {
    return guest.lastname === '' && SPECIAL_GUESTS.includes(guest.firstname.toLowerCase());
}

function codeIsAlreadyDefined(
    allNukiCodes: NukiAuthEntry[],
    guest: DbReservationEntry
): boolean {
    for (const code of allNukiCodes) {
        const partStrings = code.name.split(",");
        if (partStrings.length === 2) {
            if (
                new Date(code.allowedFromDate!).toISOString().split("T")[0] ===
                new Date(guest.arrival).toISOString().split("T")[0] &&
                new Date(code.allowedUntilDate!).toISOString().split("T")[0] ===
                new Date(guest.departure).toISOString().split("T")[0] &&
                partStrings[1].charAt(0).toLowerCase() === guest.firstname.charAt(0).toLowerCase() &&
                partStrings[1].charAt(1).toLowerCase() === guest.lastname.charAt(0).toLowerCase()
            ) {
                return true;
            }
        }
    }
    return false;
}

export async function informAllGuestsAboutCheckIn(env: Env) {
    const guestsToInform: DbReservationEntry[] = await getAllReservationsWithinNextFiveDays(env);
    const allNukiCodes = await getAllKeypadCodes(env);
    for (const guest of guestsToInform) {
        const codeAlreadyDefined = codeIsAlreadyDefined(allNukiCodes, guest);
        if (guest.phone !== undefined && guest.phone.trim() !== "" && !codeAlreadyDefined) {
            await sendCheckInMessageToGuestByWhatsApp(env, guest.phone!);
        } else if (!isSpecialGuest(guest) && !codeAlreadyDefined) {
            await sendGeneralMessageToAdmin(
                `Die Reservierung für den ${guest.arrival} mit dem Namen ${guest.firstname} ${guest.lastname} hat keine Telefonnummer. Bitte Telefonnummer nachpflegen!.`,
                env
            );
        }
    }
    const guestsWithPhoneOrSpecialGuests = guestsToInform.filter(guest => (guest.phone !== undefined && guest.phone.trim() !== "") || isSpecialGuest(guest));
    await markWhatsAppMessagesAsSent(env, guestsWithPhoneOrSpecialGuests);
    const guestsWithPhone = guestsToInform.filter(guest => guest.phone !== undefined && guest.phone.trim() !== "");
    if (guestsWithPhone.length > 0) {
        return `Es wurden ${guestsWithPhone.length} Gäste über den Check-In informiert.\n`;
    }
    return "";
}

export async function handleWhatsAppWebhookMessage(env: Env, phone: string, text: string) {
    if (!text) {
        return "No text message received.";
    }
    let conversionHistory: ConversationHistoryEntry[] = [];
    try {
        conversionHistory = await getAllWhatsAppMessagesForPhone(env, phone);
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : "Unbekannter Fehler beim Abrufen der WhatsApp-Nachrichten.";
        await sendGeneralMessageToAdmin(
            `Fehler beim Abrufen der WhatsApp-Nachrichten: ${message}`,
            env
        );
    }
    let result = await askKnowledge({ question: text, language: "de", conversationHistory: conversionHistory }, env);
    if (result === "NO_KNOWLEDGE_AVAILABLE") {
        result = "Es tut mir leid, ich konnte keine passenden Informationen zu Ihrer Frage finden / I'm sorry, I couldn't find any relevant information for your question.";
    }
    try {
        await createWhatsAppMessage(env, phone, text, "user");
        await createWhatsAppMessage(env, phone, result, "assistant");
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : "Unbekannter Fehler beim Speichern der WhatsApp-Nachricht.";
        await sendGeneralMessageToAdmin(
            `Fehler beim Speichern der WhatsApp-Nachricht: ${message}`,
            env
        );
    }
    await sendResponseToGuestByWhatsApp(env, phone, result);
}