import type { RequestHandler } from "express";
import { sendSuccess } from "../../utils/send-success.js";
import { updateProfile } from "./user.service.js";

export const getMe: RequestHandler = (req, res) => {
  sendSuccess(res, req.user);
};

export const patchMe: RequestHandler = async (req, res) => {
  // The id always comes from the verified token, never from the request.
  sendSuccess(res, await updateProfile(req.user!._id, req.body), "Profile updated");
};
