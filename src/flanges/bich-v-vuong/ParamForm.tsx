import React from 'react';
import { RectFlangeParamFields } from '../../core/components/RectFlangeParamFields';
import type { BichVParams, FlangeParamFormProps } from '../../core/types';

export const BichVParamForm: React.FC<FlangeParamFormProps<BichVParams>> = ({
  params,
  computed,
  onChange,
}) => {
  return (
    <RectFlangeParamFields
      variant="v-chuan"
      params={params}
      computed={computed}
      onChange={onChange}
    />
  );
};
