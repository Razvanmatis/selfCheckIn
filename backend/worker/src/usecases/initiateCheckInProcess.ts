import {isAdminRequest, parseAndValidateCheckInLookupPayload} from "../helper/validation.js";
import {CheckInLookupPayload} from "../types/checkInLookupPayload.js";
import {sendErrorNotificationEmail, sendGeneralMessageToAdmin} from "../services/mailService.js";
import {EnvBoth} from "../types/envBoth";
import {getAllReservationsFromDb} from "../handler/dbHandler";
import {Env} from "../types/env";
import {checkForBookingMatchByNameOrPhone} from "../helper/validation.js";
import {SmoobuReservationsResponse} from "../types/smoobuReservationsResponse";
import {sendMessageToGuestBySmoobu} from "../handler/smoobuHandler";

export async function initiateCheckInProcess(
  request: CheckInLookupPayload,
  env: EnvBoth | Env,
): Promise<string> {
  if (isAdminRequest(request, env)) {
    return "OK";
  }
  let data= await getAllReservationsFromDb(env as Env);
  if (!data || !data.bookings || data.bookings.length === 0) {
    await sendErrorNotificationEmail("Keine offenen Buchungen gefunden!",
        request.firstName + " " + request.lastName, `${request.checkInDate} - ${request.checkOutDate}`, env);
    return "validationError";
  }
  const validationResult = checkForBookingMatchByNameOrPhone(request, data);
  if (validationResult == "nameError") {
    await handleSendNameInfoMessage(data, request, env as Env);
    return "validationError";
  }
  return validationResult;
}

async function handleSendNameInfoMessage(data: SmoobuReservationsResponse, request: CheckInLookupPayload, env: Env) {
  const booking = data.bookings.find((booking) => {
    return (
        booking.arrival === request.checkInDate &&
        booking.departure === request.checkOutDate
    );
  });
  const text = `Check-In Anfrage konnte nicht validiert werden. Name stimmt nicht überein. Erwartet: '${booking?.firstname}' '${booking?.lastname}', Angefragt: '${request.firstName}' '${request.lastName}' für Check-In Datum: ${request.checkInDate} und Check-Out Datum: ${request.checkOutDate}`;
  const englishText = `Check-In request could not be validated. Name does not match. Expected: '${booking?.firstname}' '${booking?.lastname}', Requested: '${request.firstName}' '${request.lastName}' for Check-In date: ${request.checkInDate} and Check-Out date: ${request.checkOutDate}`;
  await sendGeneralMessageToAdmin(text, env);
  await sendMessageToGuestBySmoobu(booking?.id || 0, "Check-In Anfrage konnte nicht validiert werden", text + '___English version: ' + englishText, env);
}

type LambdaLikeEvent = {
  body: string | null;
};

type LambdaLikeResponse = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

export async function handler(event: LambdaLikeEvent,
                              env: EnvBoth): Promise<LambdaLikeResponse> {
  const jsonHeaders = {
    "Content-Type": "application/json"
  };
  const textHeaders = {
    "Content-Type": "text/plain; charset=utf-8"
  };
  let payload;
  try {
    payload = parseAndValidateCheckInLookupPayload(event.body);
    const result = await initiateCheckInProcess(payload, env);

    return {
      statusCode: 200,
      headers: textHeaders,
      body: result
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unbekannter Fehler im Check-In Prozess.";
    await sendErrorNotificationEmail(`Fehler im Check-In Prozess: ${message}`,
        payload?.firstName + " " + payload?.lastName, `${payload?.checkInDate} - ${payload?.checkOutDate}`, env);
    return {
      statusCode: 400,
      headers: jsonHeaders,
      body: JSON.stringify({ message })
    };
  }
}

