import type { Session, User } from 'better-auth';
import type { Auth } from '#lib/server/auth.ts';
import type { Db } from '#lib/server/db/index.ts';

declare global {
	const __APP_VERSION__: string;
	const __APP_COMMIT__: string;
	const __APP_BUILT__: string;

	namespace App {
		interface PageState {
			tvLayer?: boolean;
		}
		interface Locals {
			db: Db;
			auth: Auth;
			user?: User;
			session?: Session;
			/** The TV app, or ?tv=1: how pages look and move, never what is allowed. */
			tv: boolean;
		}
	}
}

export {};
