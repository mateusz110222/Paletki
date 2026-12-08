import type {ReactNode} from 'react';
import {Link, useLocation, useNavigate} from 'react-router';
import {useTranslation} from '../i18n/LanguageContext';

export function BackLink({to, label, className, children, showLabel = false}: {
    to: string;
    label: string;
    className: string;
    children: ReactNode;
    showLabel?: boolean;
}) {
    const {state} = useLocation();
    const navigate = useNavigate();
    const {t} = useTranslation();
    if (state?.backToPreviousEntry === true) {
        const backLabel = t('history_back_to_source');
        return <button type="button" className={className} aria-label={backLabel} title={backLabel}
            onClick={() => void navigate(-1)}>{children}{showLabel && backLabel}</button>;
    }
    return <Link to={to} className={className} aria-label={label} title={label}>{children}{showLabel && label}</Link>;
}
