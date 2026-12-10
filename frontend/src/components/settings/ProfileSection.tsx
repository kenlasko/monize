'use client';

import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import '@/lib/zodConfig';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { userSettingsApi } from '@/lib/user-settings';
import { useAuthStore } from '@/store/authStore';
import { User, UpdateProfileData } from '@/types/auth';
import { getErrorMessage } from '@/lib/errors';
import { CARD_CLASS } from '@/components/ui/Card';
import { buildUsernameSchema } from '@/lib/zod-helpers';
import { isPasswordlessUser } from '@/lib/passwordless';

const buildProfileSchema = (t: (key: string) => string, tc: (key: string) => string) => z.object({
  username: buildUsernameSchema(tc),
  firstName: z
    .string()
    .max(100, t('validation.firstNameMax'))
    .optional()
    .or(z.literal('')),
  lastName: z
    .string()
    .max(100, t('validation.lastNameMax'))
    .optional()
    .or(z.literal('')),
  // Optional: blank removes the address, and then no email is sent.
  email: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .email(t('validation.emailInvalid'))
      .max(254, t('validation.emailMax')),
  ]),
  currentPassword: z
    .string()
    .max(128, t('validation.passwordMax'))
    .optional()
    .or(z.literal('')),
});

type ProfileFormData = z.infer<ReturnType<typeof buildProfileSchema>>;

interface ProfileSectionProps {
  user: User;
  onUserUpdated: (user: User) => void;
}

export function ProfileSection({ user, onUserUpdated }: ProfileSectionProps) {
  const t = useTranslations('settings.profile');
  const tc = useTranslations('common');
  const { setUser } = useAuthStore();
  // No password to confirm an email change with: the session is the proof.
  const passwordless = isPasswordlessUser(user);
  const currentEmail = user.email ?? '';
  const currentUsername = user.username ?? '';
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm<ProfileFormData>({
    resolver: zodResolver(buildProfileSchema(t, tc)),
    defaultValues: {
      username: currentUsername,
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      email: currentEmail,
      currentPassword: '',
    },
  });

  const watchedEmail = useWatch({ control, name: 'email' });
  const isEmailChanged = (watchedEmail ?? '').trim() !== currentEmail;

  const onSubmit = async (formData: ProfileFormData) => {
    setIsUpdatingProfile(true);
    try {
      const data: UpdateProfileData = {};
      if (formData.username !== currentUsername) data.username = formData.username;
      if (formData.firstName !== (user.firstName || '')) data.firstName = formData.firstName;
      if (formData.lastName !== (user.lastName || '')) data.lastName = formData.lastName;
      if (isEmailChanged) {
        if (!passwordless && !formData.currentPassword) {
          toast.error(t('passwordRequired'));
          return;
        }
        data.email = formData.email.trim();
        if (!passwordless) data.currentPassword = formData.currentPassword;
      }

      if (Object.keys(data).length === 0) {
        toast.error(t('noChanges'));
        return;
      }

      const updatedUser = await userSettingsApi.updateProfile(data);
      onUserUpdated(updatedUser);
      setUser(updatedUser);
      setValue('currentPassword', '');
      // With email delivery configured the server only stages the change: the
      // account keeps its current email until the link sent to the new address
      // is followed, so the field goes back to the live address and the reader
      // is told where to look.
      if (data.email && updatedUser.pendingEmail && updatedUser.email !== data.email) {
        setValue('email', updatedUser.email ?? '');
        toast.success(t('toasts.confirmationSent', { email: updatedUser.pendingEmail }));
      } else {
        toast.success(t('toasts.success'));
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.updateFailed')));
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  return (
    <div className={`${CARD_CLASS} p-6 mb-6`}>
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">{t('heading')}</h2>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="mb-4">
          <Input
            label={t('usernameLabel')}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            {...register('username')}
            error={errors.username?.message}
          />
          {!errors.username && (
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t('usernameHint')}
            </p>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label={t('firstNameLabel')}
            {...register('firstName')}
            error={errors.firstName?.message}
            placeholder={t('firstNamePlaceholder')}
          />
          <Input
            label={t('lastNameLabel')}
            {...register('lastName')}
            error={errors.lastName?.message}
            placeholder={t('lastNamePlaceholder')}
          />
        </div>
        <div className="mt-4">
          <Input
            label={t('emailLabel')}
            type="email"
            {...register('email')}
            error={errors.email?.message}
            placeholder={t('emailPlaceholder')}
          />
          {user.pendingEmail ? (
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t('pendingEmailNotice', { email: user.pendingEmail })}
            </p>
          ) : (
            !errors.email && (
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                {t('emailHint')}
              </p>
            )
          )}
        </div>
        {isEmailChanged && !passwordless && (
          <div className="mt-4">
            <Input
              label={t('currentPasswordLabel')}
              type="password"
              autoComplete="current-password"
              {...register('currentPassword')}
              error={errors.currentPassword?.message}
              placeholder={t('currentPasswordPlaceholder')}
            />
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t('passwordConfirmNote')}
            </p>
          </div>
        )}
        <div className="mt-4 flex justify-end">
          <Button type="submit" isLoading={isUpdatingProfile}>
            {t('saveButton')}
          </Button>
        </div>
      </form>
    </div>
  );
}
